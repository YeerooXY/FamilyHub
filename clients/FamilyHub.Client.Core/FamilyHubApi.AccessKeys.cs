using System.Text.Json.Serialization;

namespace FamilyHub.Client.Core;

/// <summary>A key another program controls this person's music with. The server gives the key itself only once, when it is made.</summary>
public sealed record AccessKey(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("used")] DateOnly? Used = null);

public sealed record AccessKeyList(
    [property: JsonPropertyName("keys")] List<AccessKey> Keys,
    [property: JsonPropertyName("key")] string? Made = null);

public sealed partial class FamilyHubApi
{
    public Task<AccessKeyList> GetAccessKeysAsync(CancellationToken cancellationToken = default) =>
        RequestJsonAsync<AccessKeyList>(HttpMethod.Get, "/api/access-keys", cancellationToken: cancellationToken, background: true);

    public Task<AccessKeyList> MakeAccessKeyAsync(string name, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<AccessKeyList>(HttpMethod.Post, "/api/access-keys", new { name }, cancellationToken);

    public Task<AccessKeyList> RemoveAccessKeyAsync(string id, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<AccessKeyList>(HttpMethod.Delete, "/api/access-keys/" + Uri.EscapeDataString(id), cancellationToken: cancellationToken);
}
