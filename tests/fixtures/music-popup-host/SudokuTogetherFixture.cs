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
        using var forward = new HttpRequestMessage(request.Method, Server + request.RequestUri!.PathAndQuery);
        forward.Headers.Add("X-Person", user);
        if (request.Content is not null) forward.Content = new StringContent(await request.Content.ReadAsStringAsync(token), Encoding.UTF8, "application/json");
        using var reply = await Client.SendAsync(forward, token);
        return new(reply.StatusCode) { Content = new StringContent(await reply.Content.ReadAsStringAsync(token), Encoding.UTF8, "application/json") };
    }
}
