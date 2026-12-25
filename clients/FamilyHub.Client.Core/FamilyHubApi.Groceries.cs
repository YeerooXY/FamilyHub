namespace FamilyHub.Client.Core;

public sealed partial class FamilyHubApi
{
    /// <summary>Keeps a recipe's picture on the server and returns the name it is saved under.</summary>
    public async Task<string> SaveRecipePictureAsync(byte[] picture, CancellationToken cancellationToken = default)
    {
        using var content = new ByteArrayContent(picture);
        content.Headers.ContentType = new("image/jpeg");
        using var response = await SendAsync(HttpMethod.Post, "/api/recipes/pictures", content, cancellationToken);
        await EnsureSuccessAsync(response, cancellationToken);
        using var saved = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
        return saved.RootElement.GetProperty("picture").GetString()!;
    }
}
