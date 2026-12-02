using System.Net;
using System.Net.Http.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;

internal static class BetterQualityFixture
{
    private const string SourceId = "00000000002";
    private const string ReplacementId = "local-0123456789abcdef";
    private static readonly TrackQuality Lossless = new("flac", 862, true, "local");
    private static volatile string state = "";
    private static int reads, starts;
    private static WeakReference<MusicSession>? session;

    public static void Watch(MusicSession current) => session = new(current);

    public static void SetVisible(bool visible)
    {
        if (session?.TryGetTarget(out var current) == true) current.UiActive = visible;
    }

    public static object State(string state)
    {
        BetterQualityFixture.state = state == "reset" ? "" : state;
        if (state == "reset")
        {
            Interlocked.Exchange(ref reads, 0);
            Interlocked.Exchange(ref starts, 0);
        }
        return Counts();
    }

    public static object Counts() => new { reads = Volatile.Read(ref reads), starts = Volatile.Read(ref starts) };

    public static TrackQuality? Quality(string id) => id switch
    {
        "00000000001" => Lossless,
        SourceId => new("mp3", 320, false, "local"),
        "00000000003" => new(null, null, false, "youtube"),
        "00000000012" => new("opus", 128, false, "local"),
        _ => null
    };

    public static HttpResponseMessage? Reply(HttpRequestMessage request, List<MusicTrack> library, IReadOnlyList<MusicPlaylist> playlists)
    {
        var path = request.RequestUri!.AbsolutePath;
        switch (path)
        {
            case "/api/library/better-quality":
                Interlocked.Increment(ref reads);
                var current = state;
                return Json(new { jobs = Jobs(library, current) });
            case "/api/library/" + SourceId + "/better-quality" when request.Method == HttpMethod.Post:
                Interlocked.Increment(ref starts);
                if (state.Length == 0) state = "searching";
                return Json(new { job = Job(library, state) }, HttpStatusCode.Accepted);
            case "/api/library/00000000003/better-quality":
                return Json(new { error = "This recording is already lossless." }, HttpStatusCode.Conflict);
            case "/api/library/00000000011/better-quality":
                return Json(new { error = "You can start 10 song upgrades every 24 hours. Try again later." }, HttpStatusCode.TooManyRequests);
            case "/api/library/00000000012/better-quality":
                return Json(new { error = "Family profiles are not enabled on this server." }, HttpStatusCode.Conflict);
            case "/api/library" when !request.RequestUri.Query.Contains("q=", StringComparison.Ordinal):
                return Json(new { lite = true, results = CurrentLibrary(library) });
            case "/api/playlists":
                return Json(new { playlists = state != "done" ? playlists : playlists.Select(playlist => playlist with
                {
                    Tracks = playlist.Tracks.Select(track => track.SourceId == SourceId
                        ? track with { SourceId = ReplacementId } : track).ToList()
                }) });
            case "/api/search":
                return Json(new
                {
                    results = new[] { new MusicTrack
                    {
                        Id = "12345678901", Title = "Quality search track", Channel = "Fixture artist",
                        Quality = new("opus", 128, false, "youtube")
                    } },
                    complete = true
                });
            default:
                return null;
        }
    }

    private static IEnumerable<MusicTrack> CurrentLibrary(List<MusicTrack> library) =>
        state != "done" ? library : library.Select(track => track.Id == SourceId
            ? track with { Id = ReplacementId, Quality = Lossless } : track);

    private static BetterQualityJob Job(IEnumerable<MusicTrack> library, string current) => new(
        "quality-fixture", SourceId, library.First(track => track.Id == SourceId).Title, current,
        current == "downloading" ? 42 : null,
        current == "no_release" ? DateTimeOffset.UtcNow.AddDays(2) : null,
        current == "done" ? ReplacementId : null,
        current == "failed" ? "The download service is unavailable. Try again later." : null);

    private static IEnumerable<BetterQualityJob> Jobs(List<MusicTrack> library, string current)
    {
        if (current.Length == 0) yield break;
        yield return Job(library, current);
        if (current != "downloading") yield break;
        string[] samples = ["searching", "found", "swapping", "no_release", "failed"];
        for (var index = 0; index < samples.Length; index++)
        {
            var track = library[index + 6];
            yield return Job(library, samples[index]) with
            {
                Id = "quality-fixture-" + samples[index], SourceId = track.Id, Title = track.Title
            };
        }
    }

    private static HttpResponseMessage Json(object body, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = JsonContent.Create(body) };
}
