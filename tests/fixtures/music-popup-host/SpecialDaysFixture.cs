namespace MusicPopupHost;

/// <summary>Hands Wordle's special days, and what the family sees of them on Past words, to the server's own code
/// (tests/support/special_days_server.py), as the person of the session. A test can make that server slow, or cut the line.</summary>
public static class SpecialDaysFixture
{
    static readonly string? Server = Environment.GetEnvironmentVariable("WORDLE_SERVER");
    public static volatile string Trouble = "";

    public static bool Owns(Uri address) => address.AbsolutePath.StartsWith("/api/wordle/overrides", StringComparison.Ordinal)
        || Server is not null && (address.AbsolutePath.StartsWith("/api/wordle/explanation", StringComparison.Ordinal)
            || address.AbsolutePath == "/api/wordle/history" || address.AbsolutePath == "/api/wordle/family" && address.Query.Contains("date="));

    public static async Task<HttpResponseMessage> Reply(HttpRequestMessage request, string user, CancellationToken token)
    {
        if (Trouble == "slow") await Task.Delay(1500, token);
        if (Trouble == "cut" || Server is null) throw new HttpRequestException("cut");
        return await SudokuTogetherFixture.Forward(Server, request, user, token);
    }
}
