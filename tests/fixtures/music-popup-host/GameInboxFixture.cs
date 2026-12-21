using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace MusicPopupHost;

/// <summary>The server's family puzzle inbox (music_web/game_links.py), in memory for the browser tests.</summary>
public static class GameInboxFixture
{
    static readonly object Gate = new();
    static readonly List<(string Id, string Game, string Puzzle, string From, string Name)> Inbox = [];
    static readonly List<string> Sent = [];

    public static void Reset() { lock (Gate) { Inbox.Clear(); Sent.Clear(); } }

    /// <summary>A puzzle another family member sent to this profile.</summary>
    public static void Add(string game, string puzzle, string from, string name)
    {
        lock (Gate) Inbox.Add((Guid.NewGuid().ToString("N"), game, puzzle, from, name));
    }

    /// <summary>What this profile sent to the family, as "game puzzle".</summary>
    public static string[] SentPuzzles() { lock (Gate) return [.. Sent]; }

    public static async Task<HttpResponseMessage> Reply(HttpRequestMessage request, CancellationToken token)
    {
        var parts = request.RequestUri!.AbsolutePath["/api/game-inbox/".Length..].Split('/');
        object body = new { ok = true };
        if (request.Method == HttpMethod.Get)
            lock (Gate) body = new { puzzles = Inbox.Where(item => item.Game == parts[0]).Reverse()
                .Select(item => new { id = item.Id, game = item.Game, puzzle = item.Puzzle, from = item.From, name = item.Name }).ToArray() };
        else if (request.Method == HttpMethod.Post)
        {
            var puzzle = JsonNode.Parse(await request.Content!.ReadAsStringAsync(token))?["puzzle"]?.GetValue<string>() ?? "";
            lock (Gate) Sent.Add(parts[0] + " " + puzzle);
        }
        else if (request.Method == HttpMethod.Delete && parts.Length == 2)
            lock (Gate) Inbox.RemoveAll(item => item.Game == parts[0] && item.Id == parts[1]);
        return new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json") };
    }
}
