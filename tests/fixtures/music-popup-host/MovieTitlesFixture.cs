using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using System.Web;

/* A library with full title pages (artwork, facts, ratings, cast, seasons), for checks of the film screens inside the
   app's own shell. The titles live in movie-titles.json; the test page answers the picture requests. */
internal static class MovieTitlesFixture
{
    private static readonly Lazy<JsonNode> Titles = new(() =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "movie-titles.json")))!);

    public static async Task<HttpResponseMessage> Respond(HttpRequestMessage request, string path, CancellationToken token)
    {
        var titles = Titles.Value;
        return Json(path switch
        {
            "/api/movies/session" => """{"media_ticket":"fixture","url":"https://movies.fixture.test/","media_url":"https://music.fixture.test/","user":"viewer","downloads_enabled":true,"audio_tracks_enabled":true}""",
            "/api/movies/library" => Library(titles, JsonNode.Parse(await request.Content!.ReadAsStringAsync(token))!),
            "/api/movies/ratings" => new JsonObject { ["ratings"] = titles["ratings"]!.DeepClone() }.ToJsonString(),
            "/api/movies/related" => new JsonObject { ["matches"] = titles["related"]!.DeepClone() }.ToJsonString(),
            "/api/movies/trailer" => """{"youtube":"abcdefghijk"}""",
            "/api/movies/season-episodes" => """{"episodes":[]}""",
            "/api/movies/downloads" => """{"available":true,"items":[]}""",
            "/api/movies/matches" => """{"series_id":42,"seasons":[{"number":1,"episode_count":5},{"number":2,"episode_count":5}]}""",
            _ => "{}"
        });
    }

    private static string Library(JsonNode titles, JsonNode payload)
    {
        var resource = payload["path"]!.GetValue<string>();
        var query = HttpUtility.ParseQueryString(payload["query"]?.GetValue<string>() ?? "");
        JsonNode[] films = [.. titles["films"]!.AsArray()!], series = [.. titles["series"]!.AsArray()!], episodes = [.. titles["episodes"]!.AsArray()!];
        var all = films.Concat(series).Concat(episodes);
        if (resource.EndsWith("/PlaybackInfo", StringComparison.Ordinal))
            return """{"result":{"PlaySessionId":"fixture","MediaSources":[{"Id":"source","Container":"mp4","SupportsDirectPlay":true,"RunTimeTicks":54000000000,"DefaultSubtitleStreamIndex":-1,"MediaStreams":[{"Type":"Audio","Index":1,"Language":"eng"}]}]}}""";
        if (resource.StartsWith("Items/", StringComparison.Ordinal) && all.FirstOrDefault(item => resource == "Items/" + Text(item, "Id")) is { } single)
            return new JsonObject { ["result"] = single.DeepClone() }.ToJsonString();
        if (resource.StartsWith("Shows/", StringComparison.Ordinal)) return Items(episodes);
        if (resource == "UserItems/Resume") return Items([.. films.Where(Started), .. episodes.Where(Started)]);
        if (resource == "Genres") return Items([.. new[] { "Family", "Drama", "Comedy" }.Select(name => (JsonNode)new JsonObject { ["Name"] = name })]);
        if (resource != "Items") return Items([]);
        if (query["ids"] is { } ids) return Items([.. all.Where(item => ids.Split(',').Contains(Text(item, "Id")))]);
        if (query["isFavorite"] is not null) return Items([.. films.Where(item => item["UserData"]?["IsFavorite"]?.GetValue<bool>() == true)]);
        var types = query["includeItemTypes"] ?? "";
        IEnumerable<JsonNode> found = types.Contains("Movie") && types.Contains("Series") ? films.Concat(series) : types.Contains("Series") ? series : types.Contains("Movie") ? films : [];
        if (query["genres"] is { } genre) found = found.Where(item => item["Genres"]!.AsArray().Any(name => name!.GetValue<string>() == genre));
        return Items([.. found]);
    }

    private static bool Started(JsonNode item) => item["UserData"]?["PlaybackPositionTicks"] is not null;
    private static string Text(JsonNode item, string name) => item[name]!.GetValue<string>();
    private static string Items(JsonNode[] items) => new JsonObject { ["result"] = new JsonObject {
        ["Items"] = new JsonArray([.. items.Select(item => item.DeepClone())]), ["TotalRecordCount"] = items.Length } }.ToJsonString();
    private static HttpResponseMessage Json(string body) => new(HttpStatusCode.OK)
        { Content = new StringContent(body, Encoding.UTF8, "application/json") };
}
