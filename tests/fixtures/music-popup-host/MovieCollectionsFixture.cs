using System.Net;
using System.Text;
using System.Text.Json;

internal static class MovieCollectionsFixture
{
    public const string Collections = """
        {"collections":[{"id":10,"name":"Star Wars Collection","count":7,"owned_count":2,"available_count":1,"downloading_count":1,"items":[
          {"tmdb_id":1892,"kind":"movie","title":"Return of the Jedi","year":1983,"collection_order":6,"owned":false,"state":"missing"},
          {"tmdb_id":11,"kind":"movie","title":"Star Wars","year":1977,"collection_order":4,"owned":true,"state":"available"},
          {"tmdb_id":1891,"kind":"movie","title":"The Empire Strikes Back","year":1980,"collection_order":5,"owned":true,"state":"downloading"},
          {"tmdb_id":1894,"kind":"movie","title":"The Phantom Menace","year":1999,"collection_order":1,"owned":false,"state":"missing"},
          {"tmdb_id":1893,"kind":"movie","title":"Attack of the Clones","year":2002,"collection_order":2,"owned":false,"state":"missing"},
          {"tmdb_id":1895,"kind":"movie","title":"Revenge of the Sith","year":2005,"collection_order":3,"owned":false,"state":"missing"},
          {"tmdb_id":140607,"kind":"movie","title":"The Force Awakens","year":2015,"collection_order":7,"owned":false,"state":"missing"}]},
          {"id":20,"name":"Standalone Collection","count":1,"owned_count":0,"items":[
            {"tmdb_id":112,"kind":"movie","title":"Standalone Film","year":2001,"owned":false,"state":"missing"}]},
          {"id":30,"name":"Space Voyage Collection","count":2,"owned_count":0,"items":[
            {"tmdb_id":113,"kind":"movie","title":"First Voyage","year":2001,"owned":false,"state":"missing"},
            {"tmdb_id":114,"kind":"movie","title":"Last Voyage","year":2005,"owned":false,"state":"missing"}]}],
          "total":3,"limit":24,"offset":0,"order":"release"}
        """;

    private const string LocalFilm = """
        {"Id":"1234567890abcdef1234567890abcdef","Name":"Star Wars","Type":"Movie","ProductionYear":1977,
         "ProviderIds":{"Tmdb":"11"}}
        """;

    // A restarted server knows none of the tickets it gave out before.
    public static int Ticket = 1, Sessions;

    public static async Task<HttpResponseMessage?> Respond(HttpRequestMessage request, string path, CancellationToken token)
    {
        switch (path)
        {
            case "/api/movies/session":
                Interlocked.Increment(ref Sessions);
                return Json($$"""{"media_ticket":"fixture{{Ticket}}","url":"https://movies.fixture.test/","media_url":"https://music.fixture.test/media/fixture{{Ticket}}/","user":"viewer","downloads_enabled":true,"audio_tracks_enabled":true}""");
            case "/api/movies/collections":
                return request.Method == HttpMethod.Get ? Json(Collections) : new(HttpStatusCode.MethodNotAllowed);
            case "/api/movies/collections/request":
                if (request.Method != HttpMethod.Post || request.Content is null ||
                    !request.Headers.TryGetValues("X-CSRFToken", out var csrf) || csrf.SingleOrDefault() != "fixture-csrf" ||
                    !request.Headers.TryGetValues("Origin", out var origin) || origin.SingleOrDefault() != "https://music.fixture.test")
                    return new(HttpStatusCode.BadRequest);
                using (var body = JsonDocument.Parse(await request.Content.ReadAsStringAsync(token)))
                {
                    if (body.RootElement.EnumerateObject().Count() != 2 || body.RootElement.GetProperty("kind").GetString() != "movie")
                        return new(HttpStatusCode.BadRequest);
                    var tmdbId = body.RootElement.GetProperty("tmdb_id").GetInt32();
                    var state = tmdbId == 1892 ? "approved" : "failed";
                    return Json(JsonSerializer.Serialize(new { state, kind = "movie", tmdb_id = tmdbId,
                        daily_used = state == "approved" ? 1 : 0, daily_limit = 5, daily_remaining = state == "approved" ? 4 : 5 }));
                }
            case "/api/movies/library":
                using (var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token)))
                {
                    if (body.RootElement.GetProperty("ticket").GetString() != "fixture" + Ticket) return new(HttpStatusCode.NotFound);
                    var resource = body.RootElement.GetProperty("path").GetString();
                    var query = body.RootElement.GetProperty("query").GetString() ?? "";
                    return Json(resource switch
                    {
                        "Items" when query.Contains("includeItemTypes=Movie", StringComparison.Ordinal) =>
                            "{\"result\":{\"Items\":[" + LocalFilm + "],\"TotalRecordCount\":1}}",
                        "Items/1234567890abcdef1234567890abcdef" => "{\"result\":" + LocalFilm + "}",
                        "Items/1234567890abcdef1234567890abcdef/PlaybackInfo" =>
                            """{"result":{"PlaySessionId":"1","MediaSources":[{"Id":"source","Container":"mp4","SupportsDirectPlay":true,"SupportsDirectStream":true,"MediaStreams":[]}]}}""",
                        _ => """{"result":{"Items":[],"TotalRecordCount":0}}"""
                    });
                }
            default:
                return null;
        }
    }

    private static HttpResponseMessage Json(string body) => new(HttpStatusCode.OK)
        { Content = new StringContent(body, Encoding.UTF8, "application/json") };
}
