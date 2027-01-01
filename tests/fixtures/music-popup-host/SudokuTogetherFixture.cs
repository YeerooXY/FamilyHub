using System.Net;
using System.Text;

namespace MusicPopupHost;

/// <summary>Hands Sudoku together to the server's own code (tests/support/sudoku_together_server.py), as the person of the session.
/// Without that server there are no invitations.</summary>
public static class SudokuTogetherFixture
{
    static readonly string? Server = Environment.GetEnvironmentVariable("SUDOKU_TOGETHER_SERVER");
    static readonly HttpClient Client = new();
    public static volatile bool Cut;

    public static async Task<HttpResponseMessage> Reply(HttpRequestMessage request, string user, CancellationToken token)
    {
        if (Cut) throw new HttpRequestException("cut");
        if (Server is null) return new(HttpStatusCode.OK) { Content = new StringContent("""{"invites":[],"here":[],"boards":[]}""", Encoding.UTF8, "application/json") };
        return await Forward(Server, request, user, token);
    }

    /// <summary>The same for film rooms (tests/support/watch_together_server.py).</summary>
    public static readonly string? WatchServer = Environment.GetEnvironmentVariable("WATCH_SERVER");

    public static async Task<HttpResponseMessage> Forward(string server, HttpRequestMessage request, string user, CancellationToken token)
    {
        using var forward = new HttpRequestMessage(request.Method, server + request.RequestUri!.PathAndQuery);
        forward.Headers.Add("X-Person", user);
        if (request.Content is not null) forward.Content = await Copy(request.Content, token);
        using var reply = await Client.SendAsync(forward, token);
        return new(reply.StatusCode) { Content = await Copy(reply.Content, token) };
    }

    static async Task<HttpContent> Copy(HttpContent content, CancellationToken token)
    {
        var copy = new ByteArrayContent(await content.ReadAsByteArrayAsync(token));
        copy.Headers.ContentType = content.Headers.ContentType;
        return copy;
    }
}
