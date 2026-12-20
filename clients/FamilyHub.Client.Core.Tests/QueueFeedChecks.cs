using FamilyHub.App.Services;
using FamilyHub.Client.Core;

// A radio that never ends: which song it asks about next, and how the feed hands songs to the queue.
internal static class QueueFeedChecks
{
    private static int checks;
    private static void Check(bool ok, string message) { if (!ok) throw new Exception(message); checks++; }
    private static MusicTrack Song(string id, string artist, string title) => new() { Id = id, Channel = artist, Title = title };

    public static async Task<int> RunAsync()
    {
        var seeds = new RadioSeeds();
        Check(seeds.Next() is null, "An empty radio has nothing to ask about");
        var first = Song("1", "Muse", "Starlight");
        seeds.Add([first]);
        Check(seeds.Next() == first && seeds.Next() == first, "A song stays next until its list was read, so a failed request is repeated");
        seeds.Asked(first);
        seeds.Add([Song("2", "Muse", "Uprising"), Song("3", "", ""), Song("deezer:4", "Placebo", "Every You Every Me"), Song("5", "U2", "One"),
            Song("6", "Official channel", "Placebo - Meds")]);
        Check(seeds.Next()?.Id == "deezer:4", "The radio goes on with the next other artist, in the order the songs came in");
        seeds.Asked(seeds.Next()!);
        Check(seeds.Next()?.Id == "5", "Every artist has a turn");
        seeds.Asked(seeds.Next()!);
        Check(seeds.Next()?.Id == "2", "Once every artist had a turn, also one named in the title, the radio asks about their other songs");
        seeds.Asked(seeds.Next()!);
        seeds.Add([Song("7", "Keane", "Bedshaped")]);
        Check(seeds.Next()?.Id == "7", "A new artist comes before the other songs of the known ones");
        seeds.Add([Song("8", "Travis", "Sing")]);
        seeds.Postpone(seeds.Next()!);
        Check(seeds.Next()?.Id == "8", "A song the server cannot answer for lets the next one go first");
        seeds.Asked(seeds.Next()!);
        Check(seeds.Next()?.Id == "7", "A failed song is asked about again later");
        seeds.Asked(seeds.Next()!);
        seeds.Postpone(seeds.Next()!);
        Check(seeds.Next()?.Id == "6", "The only song left is asked about again");
        seeds.Asked(seeds.Next()!);
        Check(seeds.Next() is null, "Each song is asked about once");

        var rounds = new List<int>();
        var added = new List<string>();
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var feed = new QueueFeed(async (exclude, round, append, token) =>
        {
            rounds.Add(round);
            append([Song("a", "A", "One"), Song("b", "B", "Two")]);
            await release.Task.WaitAsync(token);
            append([Song("b", "B", "Two"), Song("c", "C", "Three")]);
        });
        feed.Begin([Song("a", "A", "One")]);
        var filling = feed.FillAsync(songs => added.AddRange(songs.Select(song => song.Id)));
        Check(feed.Busy && added.SequenceEqual(["b"]), "Songs reach the queue as they come in, without the ones it started with");
        await feed.FillAsync(_ => throw new Exception("A second request ran beside the first"));
        release.SetResult();
        await filling;
        Check(!feed.Busy && added.SequenceEqual(["b", "c"]) && rounds.SequenceEqual([1]), "A song came in twice");
        await feed.FillAsync(songs => added.AddRange(songs.Select(song => song.Id)));
        await feed.FillAsync(_ => { });
        Check(added.Count == 2 && rounds.SequenceEqual([1, 2]), "After an answer without new songs the feed waits before it asks again");

        var failing = new QueueFeed((_, _, _, _) => Task.FromException(new HttpRequestException("offline")));
        await failing.FillAsync(_ => { });
        var late = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var stopped = new QueueFeed(async (_, _, append, _) => { await late.Task; append([Song("z", "Z", "Late")]); });
        var waiting = stopped.FillAsync(_ => throw new Exception("A stopped feed added a song"));
        stopped.Stop();
        late.SetResult();
        await waiting;
        Check(!stopped.Busy, "A stopped feed ends quietly");
        return checks;
    }
}
