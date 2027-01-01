using System.Text.Json;

namespace FamilyHub.Client.Core;

public sealed partial class FamilyHubApi
{
    /// <summary>Uploads a picture for a special day of Wordle and returns the name it is saved under. The day shows it once the day itself is saved.</summary>
    public async Task<string> SaveWordlePictureAsync(DateOnly day, byte[] jpeg, CancellationToken cancellationToken = default)
    {
        using var content = new ByteArrayContent(jpeg);
        content.Headers.ContentType = new("image/jpeg");
        using var response = await SendAsync(HttpMethod.Put, $"/api/wordle/overrides/picture?date={day:yyyy-MM-dd}", content, cancellationToken);
        await EnsureSuccessAsync(response, cancellationToken);
        using var saved = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
        return saved.RootElement.GetProperty("picture").GetString()!;
    }
}
