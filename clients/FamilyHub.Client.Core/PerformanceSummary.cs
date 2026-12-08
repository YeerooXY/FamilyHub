using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

public readonly record struct RequestPerformance(HttpMethod Method, string Route, int StatusCode, double Milliseconds,
    long BytesSent, long BytesReceived, bool Failed);

public sealed record ScreenPerformance(int N, double P50, double P90, double Max,
    [property: JsonPropertyName("long_tasks")] int LongTasks,
    [property: JsonPropertyName("blocking_ms")] double BlockingMs,
    [property: JsonPropertyName("slow_frames")] int SlowFrames);

public sealed record PerformanceStart(
    [property: JsonPropertyName("to_home_ms"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? ToHomeMs = null,
    [property: JsonPropertyName("js_kb"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? JsKb = null,
    [property: JsonPropertyName("css_kb"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? CssKb = null,
    [property: JsonPropertyName("js_files"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? JsFiles = null,
    [property: JsonPropertyName("css_files"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? CssFiles = null,
    // Startup phases (8 Dec 2026): the app process starting to the page starting (native), the page parsed (page), the
    // first app screen drawn (first_screen). Times after native count from the page start, like to_home_ms.
    [property: JsonPropertyName("native_ms"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? NativeMs = null,
    [property: JsonPropertyName("page_ms"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? PageMs = null,
    [property: JsonPropertyName("first_screen_ms"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? FirstScreenMs = null,
    // The page start as Unix milliseconds; read from the probe to work out native_ms and never sent to the server.
    [property: JsonPropertyName("origin_ms"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? OriginMs = null);

public sealed record PerformanceMemory(
    [property: JsonPropertyName("heap_mb"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? HeapMb = null,
    [property: JsonPropertyName("dom_nodes"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? DomNodes = null);

public sealed record PerformanceProbeBatch(Dictionary<string, ScreenPerformance> Screens, PerformanceStart Start, PerformanceMemory Memory);

public sealed partial class PerformanceSummary
{
    private const int SampleLimit = 200;
    private const int NameLimit = 64;
    public const int BatchLimit = 14 * 1024;
    private readonly Dictionary<string, Samples> requests = new(StringComparer.Ordinal);
    public bool HasRequests => requests.Count != 0;

    private sealed class Samples
    {
        public readonly Queue<double> Times = new();
        public long Count, BytesIn, BytesOut, Errors;

        public (int N, double P50, double P90, double Max) Summarize()
        {
            var sorted = Times.ToArray();
            Array.Sort(sorted);
            return (sorted.Length, sorted[(int)Math.Ceiling(sorted.Length * .5) - 1],
                sorted[(int)Math.Ceiling(sorted.Length * .9) - 1], sorted[^1]);
        }
    }

    public void Record(RequestPerformance request)
    {
        if (!double.IsFinite(request.Milliseconds) || request.Milliseconds < 0) return;
        if (!requests.TryGetValue(request.Route, out var samples))
        {
            if (!ValidName().IsMatch(request.Route)) return;
            if (requests.Count == NameLimit) requests.Remove(requests.MinBy(entry => entry.Value.Count).Key);
            requests.Add(request.Route, samples = new Samples());
        }
        if (samples.Times.Count == SampleLimit) samples.Times.Dequeue();
        samples.Times.Enqueue(request.Milliseconds);
        samples.Count++;
        samples.BytesIn += Math.Max(0, request.BytesReceived);
        samples.BytesOut += Math.Max(0, request.BytesSent);
        if (request.Failed) samples.Errors++;
    }

    public (int N, double P50, double P90, double Max) Summarize(string name) =>
        requests.TryGetValue(name, out var samples) ? samples.Summarize() : default;

    public static string RouteTemplate(string method, string path)
    {
        if (Uri.TryCreate(path, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https")
            path = uri.AbsolutePath;
        var end = path.AsSpan().IndexOfAny('?', '#');
        if (end >= 0) path = path[..end];
        path = DynamicSegment().Replace(path, match =>
        {
            var segment = match.Value;
            if (segment.All(char.IsAsciiDigit)) return "{n}";
            if (segment.Length is 11 or 22 && (segment.Any(char.IsAsciiDigit)
                || segment.Any(char.IsAsciiLetterLower) && segment.Any(char.IsAsciiLetterUpper))) return "{id}";
            return segment;
        });
        path = OpaqueSegment().Replace(path, "{id}");
        path = PrivateRouteValue().Replace(path, match => match.Value == "{n}" ? "{n}" : "{id}");
        return method.ToUpperInvariant() + " " + path;
    }

    [GeneratedRegex(@"(?<=/)[A-Za-z0-9_-]+(?=/|$)")]
    private static partial Regex DynamicSegment();

    [GeneratedRegex(@"(?<=/)(?:local-[0-9a-f]{16}|[0-9a-f]{32,64}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?=/|\.|$)", RegexOptions.IgnoreCase)]
    private static partial Regex OpaqueSegment();

    [GeneratedRegex(
        @"(?<=^/api/playlists/)[^/]+(?=/[^/]+/artwork/)|" +
        @"(?<=^/api/playlists/)[A-Za-z0-9_-]{22}(?=/|$)|" +
        @"(?<=^/api/library/)[^/]+(?=/(?:download|lyrics|playback(?:-info|-source)?)(?:/|$))|" +
        @"(?<=^/api/(?:artwork|jobs|feedback)/)[^/]+(?=/|$)|" +
        @"(?<=^/api/(?:catalogue/(?:metadata|trimming)|files/links|listening/(?:pokes|rooms)|playback/handoff)/)[^/]+(?=/|$)|" +
        @"(?<=^/api/catalogue/source-quality/)[^/]+(?=/)|" +
        @"(?<=^/api/discovery/)[^/]+(?=/(?:state|play)$)|" +
        @"(?<=^/api/(?:wordle/explanation/picture|discovery/covers)/)[^/]+(?=\.jpg$)")]
    private static partial Regex PrivateRouteValue();

    [GeneratedRegex(@"\A[A-Za-z0-9 /{}<>._:-]{1,80}\z")]
    private static partial Regex ValidName();

    public JsonElement CreateBatch(string version, string platform, string install, int periodSeconds, PerformanceProbeBatch? probe)
    {
        var screens = probe?.Screens.Where(entry => ValidName().IsMatch(entry.Key))
            .OrderByDescending(entry => entry.Value.N).Take(NameLimit).ToDictionary() ?? new();
        var routes = requests.ToDictionary(entry => entry.Key, entry =>
        {
            var samples = entry.Value;
            var (_, p50, p90, _) = samples.Summarize();
            return new { n = samples.Count, p50, p90, bytes_in = samples.BytesIn, bytes_out = samples.BytesOut, errors = samples.Errors };
        });
        var batch = new { version, platform, install, period_s = periodSeconds, screens, requests = routes,
            start = probe?.Start ?? new PerformanceStart(), memory = probe?.Memory ?? new PerformanceMemory() };
        var leastUsed = screens.Select(entry => (Screen: true, entry.Key, Count: (long)entry.Value.N))
            .Concat(routes.Select(entry => (Screen: false, entry.Key, Count: entry.Value.n))).OrderBy(entry => entry.Count).ToArray();
        var json = JsonSerializer.SerializeToUtf8Bytes(batch, FamilyHubApi.JsonOptions);
        foreach (var entry in leastUsed)
        {
            if (json.Length < BatchLimit) break;
            if (entry.Screen) screens.Remove(entry.Key);
            else routes.Remove(entry.Key);
            json = JsonSerializer.SerializeToUtf8Bytes(batch, FamilyHubApi.JsonOptions);
        }
        if (json.Length >= BatchLimit) throw new ArgumentException("The performance batch metadata exceeds the byte limit.");
        using var document = JsonDocument.Parse(json.AsMemory());
        return document.RootElement.Clone();
    }
}
