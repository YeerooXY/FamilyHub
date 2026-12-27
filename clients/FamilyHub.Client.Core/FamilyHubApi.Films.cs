using System.Net;

namespace FamilyHub.Client.Core;

public sealed partial class FamilyHubApi
{
    /// <summary>Opens a piece of a film. The address holds a ticket, so it stays out of the speed reports.</summary>
    internal Task<HttpResponseMessage> OpenFilmAsync(string path, CancellationToken cancellationToken) =>
        SendCoreAsync(HttpMethod.Get, path, null, cancellationToken, 0, null, null, true, null);

    internal async Task<string> ReadFilmTextAsync(string path, CancellationToken cancellationToken)
    {
        using var response = await OpenFilmAsync(path, cancellationToken);
        if (response.StatusCode != HttpStatusCode.OK) throw new FilmPieceException(response.StatusCode);
        return await response.Content.ReadAsStringAsync(cancellationToken);
    }
}

/// <summary>The server answered a request for a film piece with something other than the piece.</summary>
public sealed class FilmPieceException(HttpStatusCode status) : Exception("The server did not send the film.")
{
    public HttpStatusCode Status { get; } = status;
}
