import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// ── Mock delle dipendenze (pattern ProfilePage.test.tsx: vi.mock dei moduli hook, NON MockedProvider) ──

vi.mock("../../../../store/useStore", () => {
  const mockStore = Object.assign(vi.fn(), {
    getState: vi.fn(() => ({})),
  });
  return { default: mockStore };
});

// AppDialog legge la preferenza drag dallo userStore tramite useDragModePreference:
// lo mockiamo per isolare il test dal wiring dello store (default "free").
vi.mock("../../../common/dialog/useDragModePreference", () => ({
  default: vi.fn(() => "free"),
}));

vi.mock("../../../../graphql/chiusureMensili/queries", () => ({
  useQueryChiusuraMensile: vi.fn(),
  useQueryValidaCompletezzaRegistri: vi.fn(),
}));

// Le mutation via mock useMutation (pattern ProfilePage)
const mockMutate = vi.fn(async () => ({ data: undefined }));
vi.mock("@apollo/client", async () => {
  const actual = await vi.importActual("@apollo/client");
  return {
    ...actual,
    useMutation: vi.fn(() => [mockMutate, { loading: false, data: undefined, error: undefined }]),
  };
});

// Stub del report (usa @mui/x-charts, non serve allo smoke test dei KPI).
vi.mock("../MonthlyClosureReport", () => ({
  default: () => <div data-testid="monthly-closure-report" />,
}));

// La griglia spese fisse è coperta dai suoi test (SpeseDataGrid, buildSpeseFisseRows):
// qui interessa COME la pagina la configura, quindi ne catturiamo le props. AG Grid
// richiederebbe theme e provider che questo smoke test non monta.
const speseGridProps = vi.fn();
vi.mock("../SpeseDataGrid", async () => {
  const actual = await vi.importActual<typeof import("../SpeseDataGrid")>("../SpeseDataGrid");
  return {
    ...actual,
    default: (props: Record<string, unknown>) => {
      speseGridProps(props);
      return <div data-testid="spese-data-grid" />;
    },
  };
});

// ── Import dopo i mock ─────────────────────────────────────────────────

import useStore from "../../../../store/useStore";
import { useQueryChiusuraMensile, useQueryValidaCompletezzaRegistri } from "../../../../graphql/chiusureMensili/queries";
import MonthlyClosureDetails from "../MonthlyClosureDetails";
import PageTitleContext from "../../../layout/headerBar/PageTitleContext";
import { DataRouterTestWrapper } from "../../../../test/helpers/dataRouterTestWrapper";

const mockUseStore = vi.mocked(useStore);
const mockUseQueryChiusuraMensile = vi.mocked(useQueryChiusuraMensile);
const mockUseQueryValidaCompletezzaRegistri = vi.mocked(useQueryValidaCompletezzaRegistri);

// ── Dati di test ───────────────────────────────────────────────────────

// Registro incluso a maggio 2026 con valori scelti per KPI aggregati deterministici:
// - totaleVendite 1000 → "Totale Vendite" = 1.000,00
// - contante 300 + elettronici 200 + fatture 100 → "Ricavo tracciato" = 600,00
// - movimentoCassa (chiusura 700 - apertura 0) - contante 300 = 400 → "Ricavo non tracc." = 400,00
//   (600 tracciato + 400 non tracciato = 1000 = Totale Vendite: i ricavi quadrano)
// - speseFornitori 150 → "Spese tracciate" = 150,00
// - speseGiornaliere 50 → "Spese non tracc." = 50,00
function makeRegistroIncluso(overrides: Record<string, unknown> = {}, incluso = true) {
  const registroId = (overrides.id as number) ?? 11;
  return {
    __typename: "RegistroCassaMensile",
    chiusuraId: 5,
    registroId,
    incluso,
    registro: {
      id: registroId,
      data: "2026-05-04",
      totaleVendite: 1000,
      incassoContanteTracciato: 300,
      incassiElettronici: 200,
      incassiFattura: 100,
      resto: 0,
      stato: "CLOSED",
      totaleApertura: 0,
      totaleChiusura: 700,
      speseFornitori: 150,
      speseGiornaliere: 50,
      ...overrides,
    },
  };
}

const mockChiusuraBozza = {
  chiusuraId: 5,
  anno: 2026,
  mese: 5,
  stato: "BOZZA",
  giorniEsclusi: null,
  note: null,
  chiusaDaUtente: null,
  chiusaIl: null,
  registriInclusi: [makeRegistroIncluso()],
  // ricavoNettoCalcolato NON deve comparire nella headline (era la vecchia strip fiscale)
  ricavoNettoCalcolato: 999,
  // Campi fiscali di pura aggregazione (presenti ma non nella headline gestionale)
  ricavoTotaleCalcolato: 1000,
  totaleContantiCalcolato: 300,
  totaleElettroniciCalcolato: 200,
  totaleFattureCalcolato: 100,
  speseTracciateRegistriCalcolate: 150,
  speseGiornaliereRegistriCalcolate: 50,
  totaleLordoCalcolato: 1000,
  totaleImponibileCalcolato: 900,
  totaleIvaCalcolato: 100,
  totaleDifferenzeCassaCalcolato: 0,
} as unknown as ChiusuraMensile;

const mockRefetch = vi.fn();
const mockSetTitle = vi.fn();

// ── Helper ─────────────────────────────────────────────────────────────

function setupStore() {
  mockUseStore.mockImplementation((selector: (state: Store) => unknown) => {
    const state = {
      setConfirmValues: vi.fn(),
      setFormDirty: vi.fn(),
    } as unknown as Store;
    return selector(state);
  });
}

function setupQueries(chiusura: ChiusuraMensile | null = mockChiusuraBozza, giorniMancanti: string[] = []) {
  mockUseQueryChiusuraMensile.mockReturnValue({
    chiusuraMensile: chiusura ?? undefined,
    loading: false,
    error: undefined,
    refetch: mockRefetch,
  } as never);
  mockUseQueryValidaCompletezzaRegistri.mockReturnValue({
    giorniMancanti,
    loading: false,
    error: undefined,
    refetch: mockRefetch,
  } as never);
}

function renderMonthlyClosureDetails(id = 5) {
  return render(
    <PageTitleContext.Provider value={{ title: "", setTitle: mockSetTitle }}>
      <DataRouterTestWrapper
        path="/gestionale/cassa/chiusura-mensile/:id"
        initialEntries={[`/gestionale/cassa/chiusura-mensile/${id}`]}
      >
        <MonthlyClosureDetails />
      </DataRouterTestWrapper>
    </PageTitleContext.Provider>
  );
}

// ── Test ────────────────────────────────────────────────────────────────

describe("MonthlyClosureDetails (smoke)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setupStore();
    setupQueries();
  });

  it("non mostra l'avviso sulle giornate chiuse ma non riconciliate (c'è un registro CLOSED)", () => {
    renderMonthlyClosureDetails(5);
    expect(screen.queryByText(/non ancora riconciliat/)).not.toBeInTheDocument();
  });

  it("il riepilogo dei registri è aperto di default e ricorda la scelta di chiuderlo", () => {
    const { unmount } = renderMonthlyClosureDetails(5);
    expect(screen.getByText("Data")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Comprimi registri giornalieri"));
    expect(localStorage.getItem("chiusura-mensile-registri-espansi")).toBe("0");
    unmount();

    renderMonthlyClosureDetails(5);
    expect(screen.getByLabelText("Espandi registri giornalieri")).toBeInTheDocument();
    expect(screen.queryByText("Data")).not.toBeInTheDocument();
  });

  it("passa alla griglia spese un'altezza maggiore del default", () => {
    renderMonthlyClosureDetails(5);
    const calls = speseGridProps.mock.calls;
    expect(calls[calls.length - 1][0].gridHeight).toBe("max(420px, 60vh)");
  });

  it("monta senza errori in modalità :id con chiusura BOZZA e mostra i KPI gestionali + la griglia spese", () => {
    renderMonthlyClosureDetails(5);

    // KPI gestionali: hero "Differenza" (l'etichetta esiste anche come header tabella registri) + valore hero univoco
    expect(screen.getAllByText("Differenza").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("€ 800,00")).toBeInTheDocument();
    // banda a 6
    expect(screen.getByText("Totale Vendite")).toBeInTheDocument();
    expect(screen.getByText("Totale Spese")).toBeInTheDocument();
    expect(screen.getByText("Ricavo tracciato")).toBeInTheDocument();
    expect(screen.getByText("Ricavo non tracc.")).toBeInTheDocument();
    expect(screen.getByText("Spese tracciate")).toBeInTheDocument();
    expect(screen.getByText("Spese non tracc.")).toBeInTheDocument();

    // Le tre differenze quadrano: totale (800) = tracciata (450) + non tracciata (350)
    expect(screen.getByText("€ 450,00")).toBeInTheDocument(); // Differenza tracciata
    expect(screen.getByText("€ 350,00")).toBeInTheDocument(); // Differenza non tracc.

    // La strip fiscale (Ricavo Netto) è stata sostituita: non deve più comparire
    expect(screen.queryByText("Ricavo Netto")).not.toBeInTheDocument();

    // La griglia spese fisse è montata ed editabile: la chiusura è in BOZZA.
    expect(screen.getByTestId("spese-data-grid")).toBeInTheDocument();
    expect(screen.getByTestId("monthly-closure-report")).toBeInTheDocument();

    const calls = speseGridProps.mock.calls;
    const props = calls[calls.length - 1][0];
    expect(props.isLocked).toBe(false);
    expect(props.persistence).toBeDefined();
    // Niente autosave: le righe si confermano col pulsante «Salva», che poi ricarica i dati.
    expect(props.manualSave).toBe(true);
    // Le righe sono trascinabili: la persistenza sa salvare l'ordine.
    expect(typeof props.persistence.reorderExpenses).toBe("function");
    expect(typeof props.onSaved).toBe("function");
    // Solo le categorie fisse: la minuta quotidiana resta sul registro giornaliero.
    expect(props.columns.categoriaOptions).toEqual(["Affitto", "Utenze", "Stipendi"]);
    // Il dialog fornitore è disattivato: pretende fornitore e documento, che una
    // spesa fissa non ha. Al suo posto c'è la colonna del metodo di pagamento.
    expect(props.columns.showPagamentoFornitore).toBe(false);
    expect(props.columns.showMetodoPagamento).toBe(true);
    expect(props.columns.showData).toBe(true);
    // "Tipo" (RIC/FA/DDT) è sempre vuota in chiusura mensile: nascosta.
    expect(props.columns.showTipo).toBe(false);
  });

  it("mette la griglia spese in sola lettura quando il mese è chiuso", () => {
    setupQueries({ ...mockChiusuraBozza, stato: "CHIUSA" } as unknown as ChiusuraMensile);

    renderMonthlyClosureDetails(5);

    const calls = speseGridProps.mock.calls;
    const props = calls[calls.length - 1][0];
    expect(props.isLocked).toBe(true);
    expect(props.persistence).toBeUndefined();
  });

  it("adatta i KPI gestionali come pura aggregazione dei SOLI registri inclusi", () => {
    // Aggiunge un registro ESCLUSO con valori enormi: NON deve contribuire agli aggregati.
    const chiusura = {
      ...mockChiusuraBozza,
      registriInclusi: [
        makeRegistroIncluso(),
        makeRegistroIncluso({ id: 22, totaleVendite: 5000 }, false),
      ],
    } as unknown as ChiusuraMensile;
    setupQueries(chiusura);

    renderMonthlyClosureDetails(5);

    // Hero = differenza aggregata dei registri inclusi (800). Il campo fiscale
    // ricavoNettoCalcolato (999) NON deve mai comparire nella headline.
    expect(screen.getByText("€ 800,00")).toBeInTheDocument();
    expect(screen.queryByText("€ 999,00")).not.toBeInTheDocument();

    // Banda: aggregati calcolati SOLO sui registri inclusi (il registro escluso da 5000 è ignorato)
    expect(screen.getByText("1.000,00")).toBeInTheDocument(); // Totale Vendite (non 6.000,00)
    expect(screen.queryByText("6.000,00")).not.toBeInTheDocument();
    expect(screen.getByText("600,00")).toBeInTheDocument(); // Ricavo tracciato
    expect(screen.getByText("150,00")).toBeInTheDocument(); // Spese tracciate
    expect(screen.getByText("50,00")).toBeInTheDocument(); // Spese non tracc.
    // Totale Spese = aggregazione client (speseTracciate 150 + speseNonTracciate 50 = 200)
    expect(screen.getByText("200,00")).toBeInTheDocument();
  });

  it("imposta il titolo 'Chiusura Mensile - …'", () => {
    renderMonthlyClosureDetails(5);
    expect(mockSetTitle).toHaveBeenCalledWith(expect.stringContaining("Chiusura Mensile -"));
    expect(mockSetTitle).toHaveBeenCalledWith(expect.stringContaining("2026"));
  });

  it("mostra le azioni di toolbar per la bozza (Indietro, Chiudi Mese, Elimina) senza il vecchio pulsante Salva", () => {
    renderMonthlyClosureDetails(5);

    expect(screen.getByText("Indietro")).toBeInTheDocument();
    expect(screen.getByText("Chiudi Mese")).toBeInTheDocument();
    expect(screen.getByText("Elimina")).toBeInTheDocument();
    // Il salvataggio è ora per-riga: il pulsante "Salva" è stato rimosso
    expect(screen.queryByText("Salva")).not.toBeInTheDocument();
  });

  it("non mostra 'Riapri Mese' su una chiusura in bozza", () => {
    renderMonthlyClosureDetails(5);
    expect(screen.queryByText("Riapri Mese")).not.toBeInTheDocument();
  });

  it("su una chiusura CHIUSA mostra 'Riapri Mese' al posto di 'Chiudi Mese' ed 'Elimina'", () => {
    setupQueries({ ...mockChiusuraBozza, stato: "CHIUSA" } as unknown as ChiusuraMensile);
    renderMonthlyClosureDetails(5);

    expect(screen.getByText("Riapri Mese")).toBeInTheDocument();
    expect(screen.queryByText("Chiudi Mese")).not.toBeInTheDocument();
    expect(screen.queryByText("Elimina")).not.toBeInTheDocument();
  });

  it("riapre il mese inviando il motivo e ricarica la chiusura; senza motivo non si può confermare", async () => {
    setupQueries({ ...mockChiusuraBozza, stato: "CHIUSA" } as unknown as ChiusuraMensile);
    renderMonthlyClosureDetails(5);

    fireEvent.click(screen.getByText("Riapri Mese"));
    // Il dialog aggiunge un secondo "Riapri Mese": l'ultimo è il pulsante di conferma.
    const pulsanti = screen.getAllByRole("button", { name: /Riapri Mese/ });
    const conferma = pulsanti[pulsanti.length - 1];
    expect(conferma).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Motivo della riapertura/), { target: { value: "  Spese mancanti  " } });
    expect(conferma).toBeEnabled();
    fireEvent.click(conferma);

    await waitFor(() => expect(mockMutate).toHaveBeenCalledWith({ variables: { chiusuraId: mockChiusuraBozza.chiusuraId, motivo: "Spese mancanti" } }));
    await waitFor(() => expect(mockRefetch).toHaveBeenCalled());
  });

  it("mostra l'alert quando la chiusura non viene trovata", () => {
    setupQueries(null);
    renderMonthlyClosureDetails(99);
    expect(screen.getByText("Chiusura non trovata.")).toBeInTheDocument();
  });
});
