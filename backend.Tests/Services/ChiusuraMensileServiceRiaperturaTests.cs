using backend.Tests.Helpers;
using duedgusto.DataAccess;
using duedgusto.Models;
using duedgusto.Services.ChiusureMensili;

namespace backend.Tests.Services;

public class ChiusuraMensileServiceRiaperturaTests
{
    private static ChiusuraMensileService CreaService(AppDbContext db) =>
        new(db, new ChiusuraMensileValidator(db));

    private static ChiusuraMensile AggiungiChiusura(AppDbContext db, int anno, int mese, string stato, string? note = null)
    {
        var chiusura = new ChiusuraMensile
        {
            Anno = anno,
            Mese = mese,
            Stato = stato,
            Note = note,
            ChiusaDa = stato == "BOZZA" ? null : 1,
            ChiusaIl = stato == "BOZZA" ? null : new DateTime(2026, 12, 9, 7, 57, 18, DateTimeKind.Utc),
        };
        db.ChiusureMensili.Add(chiusura);
        db.SaveChanges();
        return chiusura;
    }

    [Fact]
    public async Task RiapriMensile_ChiusuraChiusa_TornaInBozzaEAzzeraDatiChiusura()
    {
        using AppDbContext db = TestDbContextFactory.Create();
        Utente utente = TestDbContextFactory.CreateTestUser(db, username: "mario");
        ChiusuraMensile ottobre = AggiungiChiusura(db, 2026, 10, "CHIUSA");
        ChiusuraMensileService service = CreaService(db);

        bool trovata = await service.RiapriMensileAsync(ottobre.ChiusuraId, utente.Id, "Spese mancanti");

        Assert.True(trovata);
        ChiusuraMensile salvata = db.ChiusureMensili.Single(c => c.ChiusuraId == ottobre.ChiusuraId);
        Assert.Equal("BOZZA", salvata.Stato);
        Assert.Null(salvata.ChiusaDa);
        Assert.Null(salvata.ChiusaIl);
        Assert.False(await service.DataAppartieneAMeseChiusoAsync(new DateTime(2026, 10, 15)));
    }

    [Fact]
    public async Task RiapriMensile_AggiungeRigaDiTracciaAlleNoteEsistenti()
    {
        using AppDbContext db = TestDbContextFactory.Create();
        Utente utente = TestDbContextFactory.CreateTestUser(db, username: "mario");
        ChiusuraMensile ottobre = AggiungiChiusura(db, 2026, 10, "CHIUSA", note: "Nota originale");
        ChiusuraMensileService service = CreaService(db);

        await service.RiapriMensileAsync(ottobre.ChiusuraId, utente.Id, "  Spese mancanti  ");

        string note = db.ChiusureMensili.Single(c => c.ChiusuraId == ottobre.ChiusuraId).Note!;
        string[] righe = note.Split('\n');
        Assert.Equal("Nota originale", righe[0]);
        Assert.Matches(@"^\[Riaperta il \d{2}/\d{2}/\d{4} da mario: Spese mancanti\]$", righe[1]);
    }

    [Fact]
    public async Task RiapriMensile_ChiusuraInBozza_Rifiuta()
    {
        using AppDbContext db = TestDbContextFactory.Create();
        ChiusuraMensile novembre = AggiungiChiusura(db, 2026, 11, "BOZZA");
        ChiusuraMensileService service = CreaService(db);

        InvalidOperationException ex = await Assert.ThrowsAsync<InvalidOperationException>(
            () => service.RiapriMensileAsync(novembre.ChiusuraId, null, "Motivo"));

        Assert.Equal("Impossibile riaprire: stato attuale è 'BOZZA', deve essere 'CHIUSA'", ex.Message);
    }

    [Fact]
    public async Task RiapriMensile_MeseSuccessivoChiuso_RifiutaELasciaChiusa()
    {
        using AppDbContext db = TestDbContextFactory.Create();
        ChiusuraMensile settembre = AggiungiChiusura(db, 2026, 9, "CHIUSA");
        AggiungiChiusura(db, 2026, 10, "CHIUSA");
        ChiusuraMensileService service = CreaService(db);

        InvalidOperationException ex = await Assert.ThrowsAsync<InvalidOperationException>(
            () => service.RiapriMensileAsync(settembre.ChiusuraId, null, "Motivo"));

        Assert.Equal("Impossibile riaprire: il mese 10/2026 è già chiuso. Riaprire prima i mesi successivi.", ex.Message);
        Assert.Equal("CHIUSA", db.ChiusureMensili.Single(c => c.ChiusuraId == settembre.ChiusuraId).Stato);
    }

    [Fact]
    public async Task RiapriMensile_MeseSuccessivoChiusoInAnnoSuccessivo_Rifiuta()
    {
        using AppDbContext db = TestDbContextFactory.Create();
        ChiusuraMensile dicembre = AggiungiChiusura(db, 2026, 12, "CHIUSA");
        AggiungiChiusura(db, 2027, 1, "CHIUSA");
        ChiusuraMensileService service = CreaService(db);

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => service.RiapriMensileAsync(dicembre.ChiusuraId, null, "Motivo"));
    }

    [Fact]
    public async Task RiapriMensile_MeseSuccessivoInBozza_Consente()
    {
        using AppDbContext db = TestDbContextFactory.Create();
        ChiusuraMensile ottobre = AggiungiChiusura(db, 2026, 10, "CHIUSA");
        AggiungiChiusura(db, 2026, 11, "BOZZA");
        ChiusuraMensileService service = CreaService(db);

        Assert.True(await service.RiapriMensileAsync(ottobre.ChiusuraId, null, "Motivo"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public async Task RiapriMensile_MotivoVuoto_Rifiuta(string motivo)
    {
        using AppDbContext db = TestDbContextFactory.Create();
        ChiusuraMensile ottobre = AggiungiChiusura(db, 2026, 10, "CHIUSA");
        ChiusuraMensileService service = CreaService(db);

        InvalidOperationException ex = await Assert.ThrowsAsync<InvalidOperationException>(
            () => service.RiapriMensileAsync(ottobre.ChiusuraId, null, motivo));

        Assert.Equal("Impossibile riaprire: il motivo è obbligatorio.", ex.Message);
        Assert.Equal("CHIUSA", db.ChiusureMensili.Single(c => c.ChiusuraId == ottobre.ChiusuraId).Stato);
    }

    [Fact]
    public async Task RiapriMensile_ChiusuraInesistente_RestituisceFalse()
    {
        using AppDbContext db = TestDbContextFactory.Create();
        ChiusuraMensileService service = CreaService(db);

        Assert.False(await service.RiapriMensileAsync(999, null, "Motivo"));
    }
}
