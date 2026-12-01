using System.Text.Json;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    internal MusicSession(Action<FamilyHubApi, RequestPerformance> record) : this(origin =>
    {
        var api = new FamilyHubApi(origin);
        api.RequestCompleted += record;
        return api;
    }) { }

    internal const string PerformancePath = "/api/client-metrics";

    internal Task SendPerformanceAsync(string server, JsonElement batch, CancellationToken token)
    {
        var api = OnlineApi();
        if (api.ServerOrigin.AbsoluteUri != server) throw new InvalidOperationException("The FamilyHub server changed.");
        return api.RequestJsonAsync(HttpMethod.Post, PerformancePath, batch, token, background: true);
    }
}
