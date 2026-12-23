using System.Text.Json;
using System.Text.Json.Nodes;

namespace MusicPopupHost;

/// <summary>The server's fitness results, kept in memory for the browser tests.</summary>
public static class FitnessStoreFixture
{
    static readonly object Gate = new();
    static readonly Dictionary<string, JsonObject> Entries = [];
    static readonly Dictionary<string, byte[]> Photos = [];
    // Other family members' solved boards, by author.
    static readonly Dictionary<(string Id, string Author), JsonObject> Family = [];
    // Shared workout places by id, and other members' plan days, as /api/fitness/shared/workouts returns them.
    static readonly Dictionary<string, JsonObject> Places = [];
    static readonly List<JsonObject> FamilyDays = [];
    public static volatile bool Fail;

    public static void PutPhoto(string id, byte[] data) { lock (Gate) Photos[id] = data; }

    public static void Reset() { lock (Gate) { Entries.Clear(); Photos.Clear(); Family.Clear(); Places.Clear(); FamilyDays.Clear(); } Fail = false; ForgetToday(); }

    // The workout chosen for today and unsaved ones are kept in a file on the device.
    static void ForgetToday()
    {
        var folder = Environment.GetEnvironmentVariable("FAMILYHUB_FIXTURE_DATA");
        if (string.IsNullOrEmpty(folder)) { try { folder = Microsoft.Maui.Storage.FileSystem.AppDataDirectory; } catch (Exception) { folder = Path.GetTempPath(); } }
        foreach (var file in Directory.GetFiles(folder, "workout-memory-*.json")) File.Delete(file);
    }

    public static void PutPlace(string id, long at, string dataJson)
    {
        lock (Gate) Places[id] = new JsonObject { ["id"] = id, ["kind"] = "place", ["at"] = at, ["data"] = JsonNode.Parse(dataJson) };
    }

    public static void PutFamilyDays(string author, string daysJson)
    {
        lock (Gate) FamilyDays.Add(new JsonObject { ["id"] = author + "-plan", ["kind"] = "family-days", ["at"] = 1, ["author"] = author, ["data"] = JsonNode.Parse(daysJson) });
    }

    public static void PutFamilyWorkout(string author, string id, string dataJson)
    {
        lock (Gate) FamilyDays.Add(new JsonObject { ["id"] = id, ["kind"] = "workout", ["at"] = 1, ["author"] = author, ["data"] = JsonNode.Parse(dataJson) });
    }

    public static JsonArray ListPlaces() { lock (Gate) return new JsonArray(Places.Values.Select(place => place.DeepClone()).ToArray()); }

    /// <summary>A finished setup, so a test can start on the Fitness home screen. The weigh-in is today's, or 5 days old when asked.</summary>
    public static void SeedSetup(bool oldWeighIn)
    {
        var now = DateTimeOffset.UtcNow;
        var weighed = now.AddDays(oldWeighIn ? -5 : 0).ToUnixTimeSeconds();
        var start = DateTime.Now.ToString("yyyy-MM-dd");
        var end = DateTime.Now.AddDays(84).ToString("yyyy-MM-dd");
        var at = now.ToUnixTimeSeconds();
        Put("a1", "{\"kind\":\"profile\",\"at\":" + at + ",\"data\":{\"birth\":\"1990-05-17\",\"sex\":\"female\",\"height_cm\":168}}");
        Put("a2", "{\"kind\":\"setup\",\"at\":" + at + ",\"data\":{\"days\":[0,1,2,3,4,5,6],\"exercises\":{\"chest\":[\"bench-press\",\"push-up\"],\"back\":[\"barbell-row\",\"pull-up\"],\"shoulders\":[\"overhead-press\"],\"arms\":[\"bicep-curl\"],\"legs\":[\"squat\",\"lunge\"],\"core\":[\"plank\"]},\"devices\":[\"phone\"]}}");
        Put("a3", "{\"kind\":\"goal\",\"at\":" + at + ",\"data\":{\"type\":\"lose\",\"start\":\"" + start + "\",\"end\":\"" + end + "\",\"start_kg\":82.5,\"target_kg\":76}}");
        Put("a4", "{\"kind\":\"weighin\",\"at\":" + weighed + ",\"data\":{\"kg\":82.5}}");
    }

    public static void Put(string id, string json)
    {
        var entry = JsonNode.Parse(json)!.AsObject();
        entry["id"] = id;
        lock (Gate) Entries[id] = entry;
    }

    public static void PutFamily(string id, string author, string json)
    {
        var entry = JsonNode.Parse(json)!.AsObject();
        entry["id"] = id;
        entry["author"] = author;
        lock (Gate) Family[(id, author)] = entry;
    }

    public static async Task<HttpResponseMessage> Reply(HttpRequestMessage request, CancellationToken token)
    {
        if (Fail) return new(System.Net.HttpStatusCode.ServiceUnavailable);
        var path = request.RequestUri!.AbsolutePath;
        object body;
        // Record photos: the list of ids, one photo, or a new photo.
        if (path.StartsWith("/api/fitness/photos", StringComparison.Ordinal))
        {
            var id = path.Length > "/api/fitness/photos/".Length ? path["/api/fitness/photos/".Length..] : null;
            if (request.Method == HttpMethod.Put && id is not null)
            {
                var data = await request.Content!.ReadAsByteArrayAsync(token);
                lock (Gate) Photos[id] = data;
                return new(System.Net.HttpStatusCode.Created) { Content = new StringContent("{\"ok\":true}", System.Text.Encoding.UTF8, "application/json") };
            }
            if (id is null)
            {
                lock (Gate) body = new { ids = Photos.Keys.Order().ToList() };
                return new(System.Net.HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(body) };
            }
            byte[]? photo;
            lock (Gate) photo = Photos.GetValueOrDefault(id);
            if (photo is null) return new(System.Net.HttpStatusCode.NotFound);
            var reply = new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new ByteArrayContent(photo) };
            reply.Content.Headers.ContentType = new("image/jpeg");
            return reply;
        }
        if (request.Method == HttpMethod.Get && path.EndsWith("/shared/workouts", StringComparison.Ordinal))
        {
            lock (Gate) body = new { entries = new JsonArray([.. Places.Values.Select(place => place.DeepClone()), .. FamilyDays.Select(day => day.DeepClone())]) };
        }
        else if (request.Method == HttpMethod.Put && path.Contains("/shared/places/", StringComparison.Ordinal))
        {
            // As on the server: a save names the revision it read, and the saved revision is always newer.
            var id = path[(path.LastIndexOf('/') + 1)..];
            var sent = JsonNode.Parse(await request.Content!.ReadAsStringAsync(token))!.AsObject();
            long at = (long)sent["at"]!, expected = (long)sent["expected_at"]!;
            lock (Gate)
            {
                var known = Places.GetValueOrDefault(id) is { } place ? (long)place["at"]! : 0;
                if (known != expected) return new(System.Net.HttpStatusCode.Conflict);
                Places[id] = new JsonObject { ["id"] = id, ["kind"] = "place", ["at"] = Math.Max(at, expected + 1), ["data"] = sent["data"]!.DeepClone() };
            }
            body = new { ok = true };
        }
        else if (request.Method == HttpMethod.Get && path.EndsWith("/shared/programs", StringComparison.Ordinal))
        {
            // Every family member's patterns, each with its author; one of them belongs to another profile.
            var shared = List("program");
            shared.Add(JsonNode.Parse("""{"id":"ffffffffffffffffffffffffffffffff","kind":"program","at":1700000000,"author":"Sam","data":{"name":"Sam hills","blocks":[{"seconds":120,"kmh":6,"incline":0},{"seconds":120,"kmh":6,"incline":6}]}}"""));
            body = new { entries = shared };
        }
        else if (request.Method == HttpMethod.Get && (path.Contains("/shared/shapes/", StringComparison.Ordinal) || path.Contains("/shared/topple/", StringComparison.Ordinal)))
        {
            // As on the server: the family's solutions open once the listener has solved the same board.
            var id = path[(path.LastIndexOf('/') + 1)..];
            lock (Gate)
            {
                var own = Entries.GetValueOrDefault(id)?.DeepClone().AsObject();
                if (own is not null) own["author"] = "fixture";
                body = new { entries = own is null ? [] : new JsonArray([own, .. Family.Where(item => item.Key.Id == id).Select(item => item.Value.DeepClone())]) };
            }
        }
        else if (request.Method == HttpMethod.Get)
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
