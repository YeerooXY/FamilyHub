using System.Net;
using System.Text;
using System.Text.Json;
using FamilyHub.Client.Core;

internal static class QuickPlayFixture
{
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
            case "/api/listening/summary":
                body = new { recordings = library.Take(14).ToDictionary(track => track.Id, track => new { plays = 20 }) };
                break;
            case "/api/library" when uri.Query.Contains("q=", StringComparison.Ordinal):
                var term = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(uri.Query)["q"].ToString();
                body = new { results = library.Where(track => (track.Title + " " + track.Channel).Contains(term, StringComparison.OrdinalIgnoreCase)) };
                break;
            case "/api/quickplay":
                using (var json = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token)))
                {
                    var fields = json.RootElement;
                    if (fields.TryGetProperty("reference_tracks", out _))
                        throw new InvalidDataException("Quick play should send artist picks only.");
                    var artists = fields.GetProperty("artists").EnumerateArray().Select(artist => artist.GetString()).ToList();
                    var newSongs = fields.GetProperty("new_songs").GetBoolean();
                    var results = library.Take(artists.Count == 3 ? 7 : 12)
                        .Select((track, i) => track with { NewToListener = i % 3 == 2 })
                        .Where(track => newSongs || !track.NewToListener).ToArray();
                    var fresh = results.Count(track => track.NewToListener);
                    body = new { results, total = results.Length, style = new[] { new { genre = "R&B / Soul", share = 100 } },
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
