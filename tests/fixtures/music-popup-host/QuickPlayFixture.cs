using System.Net;
using System.Text;
using System.Text.Json;
using FamilyHub.Client.Core;

internal static class QuickPlayFixture
{
    /// <summary>The request bodies the screen sent, in order, for the browser test to read.</summary>
    public static readonly List<string> Requests = [];

    public static async Task<HttpResponseMessage?> Reply(HttpRequestMessage request, IReadOnlyList<MusicTrack> library,
        CancellationToken token)
    {
        var uri = request.RequestUri!;
        object body;
        switch (uri.AbsolutePath)
        {
            case "/api/quickplay/choices":
                body = new
                {
                    artists = new[] { "North Atlas", "Glass Harbor", "Low Coast", "Red Pines", "Cold Water",
                            "Morning Tide", "Paper Planes", "West Shore" }
                        .Select(name => new { name }),
                    close_artists = new[] { new { name = "June Echo" }, new { name = "Silver Current" } }
                };
                break;
            case "/api/playlists" when request.Method == HttpMethod.Post:
                body = new { playlist = new { id = "QuickMade0000000000000a", name = "Quick play", revision = 0, owner_id = "me", can_edit = true, tracks = Array.Empty<object>() } };
                break;
            case "/api/playlists/QuickMade0000000000000a" when request.Method == HttpMethod.Patch:
                Requests.Add(await request.Content!.ReadAsStringAsync(token));
                body = new { playlist = new { id = "QuickMade0000000000000a", name = "Quick play", revision = 1, owner_id = "me", can_edit = true, tracks = Array.Empty<object>() } };
                break;
            case "/api/listening/summary":
                body = new { recordings = library.Take(14).ToDictionary(track => track.Id, track => new { plays = 20 }) };
                break;
            case "/api/songs/artists":
                body = new { results = new[] { new { name = "Michael Bublé" }, new { name = "Michael Jackson" } }, ready = true };
                break;
            case "/api/library" when uri.Query.Contains("q=", StringComparison.Ordinal):
                var term = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(uri.Query)["q"].ToString();
                body = new { results = library.Where(track => (track.Title + " " + track.Channel).Contains(term, StringComparison.OrdinalIgnoreCase)) };
                break;
            case "/api/quickplay":
                using (var json = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token)))
                {
                    var fields = json.RootElement;
                    Requests.Add(fields.GetRawText());
                    if (fields.TryGetProperty("genres", out _) || fields.TryGetProperty("languages", out _) || fields.TryGetProperty("era", out _))
                        throw new InvalidDataException("Quick play is artists only.");
                    if (fields.GetProperty("limit").GetInt32() != 60)
                        throw new InvalidDataException("Quick play should request up to 60 songs.");
                    var newSongs = fields.GetProperty("new_songs").GetBoolean();
                    var excluded = fields.TryGetProperty("exclude", out var skip)
                        ? skip.EnumerateArray().Select(item => item.GetString()).ToHashSet() : [];
                    var batches = fields.TryGetProperty("batches", out var groups) ? groups.GetArrayLength() : 0;
                    var results = library.Where(track => !excluded.Contains(track.Id)).Take(60)
                        .Select((track, i) => track with { NewToListener = i % 3 == 2, QuickPlayBatch = batches > 0 ? i % batches : null })
                        .Where(track => newSongs || !track.NewToListener).ToArray();
                    var fresh = results.Count(track => track.NewToListener);
                    body = new { results, total = results.Length, complete = true, pending = false,
                        style = new[] { new { genre = "R&B / Soul", share = 100 } },
                        counts = new { known = results.Length - fresh, @new = fresh } };
                }
                break;
            default:
                return null;
        }
        return new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json")
        };
    }
}
