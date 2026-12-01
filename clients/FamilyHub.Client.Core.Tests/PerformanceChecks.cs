using System.Net;
using System.Text;
using System.Text.Json;
using FamilyHub.Client.Core;

internal static class PerformanceChecks
{
    public static async Task<int> RunAsync()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }

        const string route = "GET /api/library";
        var recorder = new PerformanceSummary();
        for (var index = 1; index <= 10; index++) recorder.Record(new(HttpMethod.Get, route, 200, index, 2, 10, false));
        Check(recorder.Summarize(route) == (10, 5, 9, 10), "Performance summary uses nearest-rank percentiles");
        for (var index = 0; index < 201; index++) recorder.Record(new(HttpMethod.Get, route, 200, 1, 2, 10, false));
        Check(recorder.Summarize(route) == (200, 1, 1, 1), "Performance summary keeps the latest 200 samples");

        Check(PerformanceSummary.RouteTemplate("get", "/api/playlists/abCD123456789012345678?name=private") == "GET /api/playlists/{id}",
            "Playlists use an ID placeholder and drop query strings");
        Check(PerformanceSummary.RouteTemplate("GET", "https://desktop.test/api/library/Abcdefghijk/download") == "GET /api/library/{id}/download",
            "Mixed-case recording identifiers are private");
        Check(PerformanceSummary.RouteTemplate("GET", "/api/jobs/42?watch=1") == "GET /api/jobs/{n}", "Numeric segments use a separate placeholder");
        Check(PerformanceSummary.RouteTemplate("GET", "/api/library/local-0123456789abcdef/lyrics") == "GET /api/library/{id}/lyrics"
            && PerformanceSummary.RouteTemplate("GET", "/api/preferences") == "GET /api/preferences", "Known local IDs are private and ordinary route names are retained");
        Check(PerformanceSummary.RouteTemplate("GET", "/api/playlists/Listener%20One/abCD123456789012345678/artwork/" + new string('a', 64) + ".jpg")
                == "GET /api/playlists/{id}/{id}/artwork/{id}.jpg"
            && PerformanceSummary.RouteTemplate("GET", "/api/wordle/explanation/picture/apple.jpg") == "GET /api/wordle/explanation/picture/{id}.jpg"
            && PerformanceSummary.RouteTemplate("GET", "/api/artwork/abcdefghijk") == "GET /api/artwork/{id}",
            "Known sensitive path slots hide profile, Wordle and recording values regardless of format");

        recorder.Record(new(HttpMethod.Get, route, 503, 1, 2, 10, true));
        var screen = new ScreenPerformance(3, 10, 30, 30, 1, 5, 1);
        var probe = new PerformanceProbeBatch(new() { ["search"] = screen }, new(80, 2, 3, 4, 5), new(null, 42));
        var batch = recorder.CreateBatch("2.2.0", "android", "random-install", 600, probe);
        static bool Fields(JsonElement item, params string[] fields) => item.EnumerateObject().Select(field => field.Name).Order().SequenceEqual(fields.Order());
        Check(Fields(batch, "version", "platform", "install", "period_s", "screens", "requests", "start", "memory")
            && batch.GetProperty("period_s").GetInt32() == 600, "Metrics use the contract envelope");
        var requestStats = batch.GetProperty("requests").GetProperty(route);
        Check(Fields(requestStats, "n", "p50", "p90", "bytes_in", "bytes_out", "errors")
            && requestStats.GetProperty("n").GetInt32() == 212 && requestStats.GetProperty("bytes_in").GetInt32() == 2120
            && requestStats.GetProperty("bytes_out").GetInt32() == 424 && requestStats.GetProperty("errors").GetInt32() == 1,
            "Request cost covers every observation, with percentiles over the retained timings");
        Check(Fields(batch.GetProperty("screens").GetProperty("search"), "n", "p50", "p90", "max", "long_tasks", "blocking_ms", "slow_frames")
            && Fields(batch.GetProperty("start"), "to_home_ms", "js_kb", "css_kb", "js_files", "css_files")
            && Fields(batch.GetProperty("memory"), "dom_nodes"), "Screen and startup fields use the contract names and omit unavailable heap size");

        for (var index = 0; index < 63; index++) recorder.Record(new(HttpMethod.Get, "GET /api/" + new string('r', 65) + index, 200, 1, 0, 0, false));
        for (var index = 0; index < 65; index++) probe.Screens.Add(new string('s', 75) + index, screen with { N = 1 });
        var trimmed = recorder.CreateBatch("2.2.0", "android", "random-install", 600, probe);
        var trimmedScreens = trimmed.GetProperty("screens");
        var trimmedRoutes = trimmed.GetProperty("requests");
        Check(Encoding.UTF8.GetByteCount(trimmed.GetRawText()) < PerformanceSummary.BatchLimit
            && trimmedScreens.EnumerateObject().Count() <= 64 && trimmedRoutes.EnumerateObject().Count() <= 64
            && trimmedScreens.TryGetProperty("search", out _) && trimmedRoutes.TryGetProperty(route, out _)
            && trimmedScreens.EnumerateObject().Count() + trimmedRoutes.EnumerateObject().Count() < 128, "Guard drops the least used names to meet the byte and name limits");

        const string upload = "{\"title\":\"réponse\"}";
        var reply = Encoding.UTF8.GetBytes("{\"result\":\"á\"}");
        var error = Encoding.UTF8.GetBytes("{\"error\":\"Unavailable.\"}");
        using var api = new FamilyHubApi(new Uri("https://metrics.test"), new Handler(request => Task.FromResult(request.RequestUri!.AbsolutePath switch
        {
            "/api/playlists/abCD123456789012345678" => new HttpResponseMessage(HttpStatusCode.OK) { Content = new UnknownLengthContent(reply) },
            "/api/library" => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) { Content = new ByteArrayContent(error) },
            "/api/client-metrics" => new HttpResponseMessage(HttpStatusCode.NoContent),
            _ => throw new HttpRequestException("Connection lost")
        })));
        var observed = new List<RequestPerformance>();
        api.RequestCompleted += (_, value) => observed.Add(value);
        api.RequestCompleted += (_, _) => throw new InvalidOperationException("Metrics observer failed");
        await api.FilesRequestAsync(HttpMethod.Patch, "/api/playlists/abCD123456789012345678?secret=hidden", upload);
        Check(observed is [{ StatusCode: 200, Method: var method, Route: "PATCH /api/playlists/{id}", Failed: false } ok]
            && method == HttpMethod.Patch && ok.BytesSent == Encoding.UTF8.GetByteCount(upload) && ok.BytesReceived == reply.Length
            && double.IsFinite(ok.Milliseconds) && ok.Milliseconds >= 0, "Success reports once with UTF-8 bytes and the templated route");
        try { await api.RequestJsonAsync<JsonElement>(HttpMethod.Get, "/api/library"); }
        catch (FamilyHubApiException failure) when (failure.StatusCode == 503) { }
        Check(observed.Count == 2 && observed[1] is { Route: route, StatusCode: 503, BytesSent: 0, Failed: true } failed
            && failed.BytesReceived == error.Length && failed.Milliseconds >= 0, "A server error reports once with status, elapsed time and response size");
        var parsed = await api.RequestJsonAsync<JsonElement>(HttpMethod.Get, "/api/playlists/abCD123456789012345678");
        Check(parsed.GetProperty("result").GetString() == "á" && observed[2].BytesReceived == reply.Length, "JSON reads count bytes without a Content-Length header");
        await api.RequestJsonAsync(HttpMethod.Post, "/api/client-metrics", batch, background: true);
        Check(observed.Count == 4 && observed[3] is { StatusCode: 204, BytesReceived: 0, Failed: false }, "A successful empty batch response requires no JSON body");
        try { await api.RequestJsonAsync<JsonElement>(HttpMethod.Get, "/api/connection-lost"); }
        catch (HttpRequestException) { }
        Check(observed.Count == 5 && observed[4] is { StatusCode: 0, BytesReceived: 0, Failed: true }, "Transport exceptions report once and stay visible to the caller");
        return checks;
    }

    private sealed class UnknownLengthContent(byte[] bytes) : ByteArrayContent(bytes)
    {
        protected override bool TryComputeLength(out long length) { length = 0; return false; }
    }
}
