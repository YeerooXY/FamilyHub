using System.Text.Json;
using FamilyHub.Client.Core;

internal static class FitnessRecordsChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        FitnessEntry AsEntry(PendingFitness pending) => new(pending.Id, pending.Kind, pending.At, JsonSerializer.Deserialize<JsonElement>(pending.DataJson));
        bool IsServerId(string id) => id.Length == 32 && id.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');
        var when = DateTimeOffset.FromUnixTimeSeconds(1796000000);

        var log = new LiftLog(when, " Bench press ", [new LoggedSet(40, 10, 4, true), new LoggedSet(60, 8, 2, false)], " felt good ");
        var lift = FitnessRecords.Lift(log);
        Check(lift.Kind == "lift" && lift.At == 1796000000 && IsServerId(lift.Id), "A lift gets a kind, start time and 32-hex id");
        Check(JsonElement.DeepEquals(AsEntry(lift).Data, JsonSerializer.Deserialize<JsonElement>(
            """{"exercise":"Bench press","sets":[{"kg":40,"reps":10,"rir":4,"warmup":true},{"kg":60,"reps":8,"rir":2,"warmup":false}],"note":"felt good"}""")),
            "Lift uses the server payload fields");
        var back = AsEntry(lift).ToLiftLog();
        Check(back.Exercise == "Bench press" && back.Note == "felt good" && back.Sets.Count == 2 && back.When == when, "A lift reads back trimmed");
        Check(back.Sets[0].Warmup && !back.Sets[1].Warmup && back.Sets[1] == new LoggedSet(60, 8, 2, false), "Set values and warm-up flags survive");
        Check(back.Working.Count == 1 && back.Working[0].ToLiftSet() == new LiftSet(60, 8, 2), "Working sets leave out warm-ups");
        Check(!AsEntry(FitnessRecords.Lift(log with { Note = "  " })).Data.TryGetProperty("note", out _), "A blank note is omitted");
        Check(AsEntry(FitnessRecords.Lift(log with { Note = null })).ToLiftLog().Note is null, "A missing note reads as null");

        var program = new CardioProgram(" Hills ", [new CardioBlock(300, 5.5), new CardioBlock(60, 8, 4.5)]);
        var saved = FitnessRecords.Program(program, when, new string('c', 32));
        Check(saved.Id == new string('c', 32) && saved.Kind == "program" && saved.At == 1796000000, "A program keeps its id and created time");
        Check(JsonElement.DeepEquals(AsEntry(saved).Data, JsonSerializer.Deserialize<JsonElement>(
            """{"name":"Hills","blocks":[{"seconds":300,"kmh":5.5,"incline":0},{"seconds":60,"kmh":8,"incline":4.5}]}""")),
            "Program uses the server payload fields");
        var read = AsEntry(saved).ToCardioProgram();
        Check(read.Name == "Hills" && read.Blocks.Count == 2 && read.Blocks[1] == new CardioBlock(60, 8, 4.5) && read.Blocks[0].InclinePercent == 0, "A program reads back");
        var newProgram = FitnessRecords.Program(program, when);
        Check(IsServerId(newProgram.Id) && newProgram.Id != FitnessRecords.Program(program, when).Id, "New programs get distinct 32-hex ids");

        var run = new CardioRun(when, " ", 1800, 250.5, 78.4, true);
        var cardio = FitnessRecords.Cardio(run);
        var cardioEntry = AsEntry(cardio);
        Check(cardio.Kind == "cardio" && IsServerId(cardio.Id) && cardioEntry.ToCardioRun() == (run with { Name = "" }), "A cardio run supports a blank name");
        Check(JsonElement.DeepEquals(cardioEntry.Data, JsonSerializer.Deserialize<JsonElement>(
            """{"name":"","seconds":1800,"kcal":250.5,"kg":78.4,"stoppedEarly":true}""")),
            "Cardio uses the server payload fields");

        var path = Path.Combine(Path.GetTempPath(), "fh-records-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            var outbox = new FitnessOutbox(path);
            outbox.Add(saved);
            outbox.Add(FitnessRecords.Program(program with { Name = "Hills 2" }, when, saved.Id));
            Check(outbox.Pending() is [var edited] && edited.At == saved.At && AsEntry(edited).ToCardioProgram().Name == "Hills 2",
                "An edited program replaces the waiting one and keeps its created time");
        }
        finally
        {
            File.Delete(path);
            File.Delete(path + ".tmp");
        }
        return checks;
    }
}
