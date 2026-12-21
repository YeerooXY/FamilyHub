using System.Text.Json;
using FamilyHub.Client.Core;

/// <summary>Light days ("Under the weather"), days before the start, sessions done elsewhere, the week's totals and unsent entries.</summary>
internal static class FitnessSessionChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        static DateTimeOffset At(int day, int hour = 10, int minute = 0) => new(new DateTime(2026, 12, day, hour, minute, 0, DateTimeKind.Local));
        static LiftLog Log(int day, double kg, int reps, int rir, bool light = false, int sets = 3, string exercise = "Bench press") =>
            new(At(day), exercise, Enumerable.Repeat(new LoggedSet(kg, reps, rir, false), sets).ToList(), Light: light);

        // A new lifter has missed nothing: planned days before the start do not count (19 Dec 2026, Saturday; Monday is the 14th).
        int[] liftDays = [0, 2, 4];
        var saturday = new DateOnly(2026, 12, 19);
        Check(PlanEngine.TrainingDay(liftDays, [], saturday, saturday) == 5, "Setup on Saturday leaves Saturday a rest day");
        Check(PlanEngine.TrainingDay(liftDays, [], new DateOnly(2026, 12, 16), saturday) == 2, "Setup on Wednesday counts from Wednesday");
        Check(PlanEngine.TrainingDay(liftDays, [], new DateOnly(2026, 12, 1), saturday) == 0, "A lifter who started earlier makes up Monday");
        Check(PlanEngine.TrainingDay(liftDays, [At(3)], saturday, saturday) == 0, "A goal set again today forgets no missed day");
        Check(PlanEngine.TrainingDay(liftDays, [At(16)], saturday, saturday) == 4, "Wednesday's first session leaves Friday to make up");
        Check(PlanEngine.TrainingDay(liftDays, [], null, saturday) == 0, "Without a start every planned day counts");

        // Under the weather: one set fewer, about ten percent lighter on loadable weights, more rest. The plan itself stays.
        WeightLadder? Plates(Exercise _) => new([new LadderStep(20, 2.5, 120)]);
        var day = new PlanDay(0, DayType.Hypertrophy, [new("bench-press", 3, 10, 60, 120), new("push-up", 3, 12, 0, 45), new("lateral-raise", 1, 12, 20, 600)]);
        var light = PlanEdits.Light(day, true, Plates);
        Check(light.Light && light.Items.SequenceEqual(day.Items), "A light day keeps the normal plan underneath");
        var shown = PlanEdits.Shown(light, Plates);
        Check(shown.Items[0] == new PlanItem("bench-press", 2, 10, 55, 135), "A light day takes a set and ten percent off and adds rest, got " + shown.Items[0]);
        Check(shown.Items[1] == new PlanItem("push-up", 2, 10, 0, 60), "Bodyweight work loses a fifth of its reps, got " + shown.Items[1]);
        Check(shown.Items[2] is { Sets: 1, Kg: 20, Reps: 10, RestSeconds: 180 }, "At the lightest weight the reps come down, one set stays and rest stops at its limit, got " + shown.Items[2]);
        Check(PlanEngine.Minutes(shown) < PlanEngine.Minutes(day), "A light day is shorter");
        Check(PlanEdits.Shown(day, Plates) == day && PlanEdits.Shown(PlanEdits.Light(light, false, Plates), Plates).Items.SequenceEqual(day.Items), "Turning it off brings the plan back");
        var max = PlanEdits.Shown(new PlanDay(0, DayType.Max, [new("bench-press", 1, 1, 100, 180)], Light: true), Plates);
        Check(max is { Type: DayType.Strength, Items: [{ Sets: 3, Reps: 5, RestSeconds: 135, Kg: >= 70 and <= 80 }] }, "A light max check is three sets of five, got " + max.Items[0]);
        var strong = PlanEdits.Strong(day, true, Plates);
        var shortPlan = day with { Items = [.. day.Items, new("burpee", 3, 12, 0, 30)] };
        var savedStrong = FitnessSetupEntries.Plan(new PlanWeek(new DateOnly(2026, 12, 14), [PlanEdits.Strong(shortPlan, true, Plates)]), At(14));
        var reloadedStrong = FitnessState.From([savedStrong.ToEntry()]).Week!.Days[0];
        Check(reloadedStrong.Items[^1].RestSeconds == 30 && PlanEdits.Strong(reloadedStrong, false, Plates).Items.Select(item => item.RestSeconds).SequenceEqual(shortPlan.Items.Select(item => item.RestSeconds)), "Strong rest symmetry, including conditioning, survives saving the plan");
        Check(PlanEdits.Light(strong, true, Plates) is { Strong: false, Light: true } swapped && swapped.Items[0].Kg == 60, "Choosing light takes the strong load back first");
        Check(PlanEdits.Strong(light, true, Plates) is { Strong: true, Light: false } raised && raised.Items[0].Kg > 60, "Choosing strong ends the light day");
        Check(PlanEdits.Light(new PlanDay(3, DayType.Rest, []), true, Plates) == new PlanDay(3, DayType.Rest, []), "A rest day has nothing to ease");

        // Both marks survive a save, and only a set mark is sent (an older server refuses fields it does not know).
        var week = new PlanWeek(new DateOnly(2026, 12, 14), Enumerable.Range(0, 7).Select(i => i == 0 ? light : new PlanDay(i, DayType.Rest, [])).ToList());
        var saved = FitnessSetupEntries.Plan(week, At(14));
        Check(saved.DataJson.Contains("\"light\":true") && !saved.DataJson.Contains("strong"), "A light day is saved with the plan");
        Check(FitnessState.From([saved.ToEntry()]).Week is { } read && read.Days[0].Light && read.Days[0].Items[0].Kg == 60, "A light day reads back with its normal plan");
        var lightLog = FitnessRecords.Lift(Log(14, 55, 10, 2, light: true));
        Check(lightLog.ToEntry().ToLiftLog().Light && !FitnessRecords.Lift(Log(14, 55, 10, 2)).DataJson.Contains("light"), "A light session is marked, a usual one is not");

        // Progression: a light session never lowers the plan; beating every number earns the usual step.
        double Up(double kg) => kg + 2.5;
        double Down(double kg) => Math.Floor(kg / 2.5) * 2.5;
        LiftProgression.NextLoad? Next(params LiftLog[] logs) => LiftProgression.Next(logs, At(17), 10, 2, Up, Down,
            (estimate, reps, rir) => new(Down(estimate / (1 + (reps + rir) / 30.0)), reps));
        var usual = Next(Log(10, 60, 10, 2));
        Check(usual is { Kg: 62.5, Reps: 10 }, "A hit goes up a step, got " + usual);
        Check(Next(Log(10, 60, 10, 2), Log(14, 55, 10, 2, light: true)) == usual, "A light session on target leaves the next weight alone");
        Check(Next(Log(10, 60, 10, 2), Log(14, 55, 6, 0, light: true)) == usual, "A light session that falls short is no miss");
        Check(Next(Log(7, 60, 8, 0), Log(10, 60, 8, 0)) is { Kg: < 60 } && Next(Log(10, 60, 8, 0), Log(14, 60, 8, 0, light: true)) is { Kg: 60 },
            "A short light session never becomes the second miss in a row");
        Check(Next(Log(10, 60, 10, 2), Log(14, 55, 14, 4, light: true)) is { } beaten && (beaten.Kg > usual!.Kg || beaten.Reps > usual.Reps), "Beating every number on a light day adds the usual step");
        Check(LiftProgression.Beaten(Log(14, 55, 11, 2), 10) && LiftProgression.Beaten(Log(14, 55, 10, 3), 10) && !LiftProgression.Beaten(Log(14, 55, 10, 2), 10)
            && !LiftProgression.Beaten(Log(14, 55, 9, 5), 10), "Over the number means more reps or more left than planned, in every set");
        Check(!LiftProgression.Beaten(new LiftLog(At(14), "Bench press", [new(55, 12, 2, false), new(55, 10, 1, false)]), 10), "One set on target is not over the number");
        Check(Next(Log(14, 55, 10, 2, light: true)) is { Kg: >= 55 }, "A lifter with only light sessions still gets a weight");
        Check(LiftProgression.Estimate([Log(10, 60, 10, 2), Log(14, 50, 8, 2, light: true)], At(15)) == LiftProgression.Estimate([Log(10, 60, 10, 2)], At(11)),
            "A light session keeps the estimate and counts as training");

        // Sessions done elsewhere.
        var ride = new ActivityLog(At(15, 18), "cycling", 2700, "moderate", 340.4, 14.5);
        var entry = Activities.Entry(ride);
        Check(JsonElement.DeepEquals(entry.ToEntry().Data, JsonSerializer.Deserialize<JsonElement>(
            """{"sport":"cycling","seconds":2700,"effort":"moderate","kcal":340,"km":14.5}""")), "A ride uses the server payload fields, got " + entry.DataJson);
        Check(entry.ToEntry().ToActivity() == ride with { Kcal = 340 } && !Activities.Entry(ride with { Km = null }).DataJson.Contains("km"), "A ride reads back, with or without a distance");
        Check(Activities.Entry(ride, entry.Id).Id == entry.Id && Activities.Find("rowing").Id == Activities.Other, "An edit keeps its id and an unknown sport reads as other exercise");
        Check(Math.Abs(Activities.Kcal(Activities.Find("cycling"), "moderate", 3600, 80) - 544) < 0.01, "An hour of cycling at 6.8 MET and 80 kcal an hour is 544 kcal");
        Check(Activities.Sports.All(sport => sport.Easy < sport.Moderate && sport.Moderate < sport.Hard), "A harder effort always costs more");

        // The week starts on Monday and counts days, with the energy of everything logged.
        var lifted = new LiftLog(At(14, 9), "Bench press", [new(60, 10, 2, false, 40, At(14, 9, 1)), new(60, 10, 2, false, 40, At(14, 9, 3))]);
        Check(Math.Abs(LiftEstimates.Kcal(lifted, 80) - 80 * 5 * 160 / 3600.0) < 0.01, "Logged lifting costs its sets and the rest between them");
        Check(LiftEstimates.Kcal(lifted with { Sets = [lifted.Sets[0], lifted.Sets[1] with { At = At(14, 11) }] }, 80) < 80 * 5 * 400 / 3600.0, "A long pause does not count as training");
        Check(LiftEstimates.Kcal(new LiftLog(At(14), "My own lift", [new(10, 10, 2, false), new(10, 10, 2, false)]), 80) is > 5 and < 20, "Sets without times still cost something");
        var run = FitnessRecords.Cardio(new CardioRun(At(14, 11), "Walk", 1800, 200, 80, false));
        FitnessEntry[] entries = [FitnessRecords.Lift(lifted).ToEntry(), FitnessRecords.Lift(lifted with { Exercise = "Deadlift" }).ToEntry(), run.ToEntry(), entry.ToEntry(),
            FitnessRecords.Lift(Log(13, 60, 10, 2)).ToEntry(), FitnessSetupEntries.Plan(week, At(16)).ToEntry()];
        var total = FitnessWeek.From(entries, saturday, 80);
        Check(total.Days == 2 && total.CardioMinutes == 75, "Two exercises and a run on Monday are one day, the ride a second; Sunday belongs to last week, got " + total);
        Check(Math.Abs(total.Kcal - (200 + 340 + 2 * LiftEstimates.Kcal(lifted, 80))) < 0.01, "Calories include lifting, got " + total.Kcal);

        // A refresh keeps what this device changed, also when the change was sent while the refresh was loading.
        PendingFitness Plan(string id, int hour) => FitnessSetupEntries.Plan(week, At(14, hour), id);
        var older = Plan("plan", 9).ToEntry();
        long PlanAt(IReadOnlyList<FitnessEntry> all) => all.Single(item => item.Id == "plan").At;
        Check(PlanAt(FitnessRefresh.Merge([older], [Plan("plan", 11)], [])) == At(14, 11).ToUnixTimeSeconds(), "A plan sent during a refresh is not replaced by the server's older copy");
        Check(PlanAt(FitnessRefresh.Merge([Plan("plan", 12).ToEntry()], [Plan("plan", 11)], [])) == At(14, 12).ToUnixTimeSeconds(), "A plan changed later on another device wins");
        Check(FitnessRefresh.Merge([older], [Plan("plan", 11)], [("plan", null)]).Count == 0, "An entry removed during a refresh stays removed");

        // Unsent entries: a newer version saved during a send stays, and one can be taken out.
        var path = Path.Combine(Path.GetTempPath(), "fh-sessions-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            var outbox = new FitnessOutbox(path);
            outbox.Add(entry);
            var newer = Activities.Entry(ride with { Seconds = 3600 }, entry.Id);
            outbox.FlushAsync(_ => { outbox.Add(newer); throw new HttpRequestException("offline"); }).GetAwaiter().GetResult();
            Check(outbox.Pending() is [var kept] && kept == newer, "A newer version saved during a send stays in the list");
            outbox.Remove(item => item.Id == entry.Id);
            Check(outbox.Pending().Count == 0, "A waiting entry can be taken out");
            PendingFitness first = Activities.Entry(ride), second = Activities.Entry(ride);
            outbox.Add(first); outbox.Add(second);
            var went = outbox.FlushAsync(item => item == first ? throw new FamilyHubApiException("refused", 400) : Task.CompletedTask).GetAwaiter().GetResult();
            Check(went == 1 && outbox.Pending() is [var refused] && refused == first, "An entry the server refuses waits and lets the next one through");
            outbox.Add(second);
            went = outbox.FlushAsync(_ => throw new FamilyHubApiException("down", 503)).GetAwaiter().GetResult();
            Check(went == 0 && outbox.Pending().Count == 2, "A server that is down keeps everything waiting");
            // Two flushes at once: the newer plan is sent last.
            outbox.Remove(_ => true);
            var order = new List<int>();
            var held = new TaskCompletionSource();
            outbox.Add(Activities.Entry(ride with { Seconds = 600 }, "same"));
            var slow = outbox.FlushAsync(async item => { await held.Task; order.Add(item.ToEntry().ToActivity().Seconds); });
            outbox.Add(Activities.Entry(ride with { Seconds = 900 }, "same"));
            var quick = outbox.FlushAsync(item => { order.Add(item.ToEntry().ToActivity().Seconds); return Task.CompletedTask; });
            held.SetResult();
            Task.WaitAll(slow, quick);
            Check(order is [600, 900] && outbox.Pending().Count == 0, "Two sends at once arrive in order, got " + string.Join(", ", order));
        }
        finally { File.Delete(path); File.Delete(path + ".tmp"); }
        return checks;
    }
}
