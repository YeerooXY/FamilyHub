using FamilyHub.Client.Core;

namespace MusicPopupHost;

public static class WorkoutFixture
{
    public static void Map(WebApplication app)
    {
        app.MapPost("/fixture/workout/reset", () =>
        {
            FitnessStoreFixture.Reset();
            var seed = FitnessRecords.Lift(new LiftLog(DateTimeOffset.UtcNow.AddDays(-3), "Flat dumbbell bench",
                [new LoggedSet(15, 6, 4, true), new LoggedSet(25, 8, 2, false)]), new string('a', 32));
            FitnessStoreFixture.Put(seed.Id, System.Text.Json.JsonSerializer.Serialize(new
            {
                kind = seed.Kind,
                at = seed.At,
                data = System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>(seed.DataJson)
            }));
        });
        app.MapGet("/fixture/workout/entries", () => Results.Json(FitnessStoreFixture.List("lift")));
    }
}
