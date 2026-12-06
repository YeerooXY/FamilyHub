using System.Text.Json;
using System.Text.Json.Nodes;

namespace MusicPopupHost;

/// <summary>The server's fitness results, kept in memory for the browser tests.</summary>
public static class FitnessStoreFixture
{
    static readonly object Gate = new();
    static readonly Dictionary<string, JsonObject> Entries = [];
    public static volatile bool Fail;

    public static void Reset() { lock (Gate) Entries.Clear(); Fail = false; }

    public static void Put(string id, string json)
    {
        var entry = JsonNode.Parse(json)!.AsObject();
        entry["id"] = id;
        lock (Gate) Entries[id] = entry;
    }

    public static async Task<HttpResponseMessage> Reply(HttpRequestMessage request, CancellationToken token)
    {
        if (Fail) return new(System.Net.HttpStatusCode.ServiceUnavailable);
        var path = request.RequestUri!.AbsolutePath;
        object body;
        if (request.Method == HttpMethod.Get)
            body = new { entries = List(System.Web.HttpUtility.ParseQueryString(request.RequestUri.Query)["kind"]) };
        else if (request.Method == HttpMethod.Put)
        {
            Put(path[(path.LastIndexOf('/') + 1)..], await request.Content!.ReadAsStringAsync(token));
            body = new { ok = true };
        }
        else
        {
            lock (Gate) Entries.Remove(path[(path.LastIndexOf('/') + 1)..]);
            body = new { ok = true };
        }
        return new(System.Net.HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(body), System.Text.Encoding.UTF8, "application/json") };
    }

    public static JsonArray List(string? kind)
    {
        lock (Gate)
            return new JsonArray(Entries.Values.Where(e => kind is null || (string?)e["kind"] == kind)
                .OrderByDescending(e => (long)e["at"]!).Select(e => (JsonNode)JsonNode.Parse(e.ToJsonString())!).ToArray());
    }
}
