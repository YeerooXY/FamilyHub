using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;

namespace FamilyHub.Client.Core;

/// <summary>
/// Photos kept with personal records. A photo's id comes from the exercise and the second the record set was logged, so the
/// saved lift needs no change and any device can find the photo for a record. Photos are kept on the phone first and uploaded
/// when the server answers; a photo that could not be sent waits for the next try.
/// </summary>
public sealed class FitnessPhotos(string folder)
{
    public const int MaxBytes = 900 * 1024;

    public static string Id(string exercise, DateTimeOffset at) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(exercise.Trim().ToLowerInvariant() + "\n" + at.ToUnixTimeSeconds())))[..32].ToLowerInvariant();

    public static bool IsJpeg(byte[] data) =>
        data.Length is >= 16 and <= MaxBytes && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF && data[^2] == 0xFF && data[^1] == 0xD9;

    string File(string id) => Path.Combine(folder, id + ".jpg");
    string Marker(string id) => Path.Combine(folder, id + ".pending");

    /// <summary>Keeps a new photo on this device and marks it for upload.</summary>
    public void Keep(string id, byte[] jpeg)
    {
        if (!IsJpeg(jpeg)) throw new ArgumentException("Use a JPEG photo of up to 900 KB.", nameof(jpeg));
        Directory.CreateDirectory(folder);
        System.IO.File.WriteAllBytes(File(id), jpeg);
        System.IO.File.WriteAllText(Marker(id), "");
    }

    /// <summary>Keeps a photo fetched from the server, so it opens offline next time.</summary>
    public void Cache(string id, byte[] jpeg)
    {
        if (!IsJpeg(jpeg)) return;
        Directory.CreateDirectory(folder);
        System.IO.File.WriteAllBytes(File(id), jpeg);
    }

    public byte[]? Read(string id) => System.IO.File.Exists(File(id)) ? System.IO.File.ReadAllBytes(File(id)) : null;

    public IReadOnlyList<string> Pending() => Directory.Exists(folder)
        ? Directory.GetFiles(folder, "*.pending").Select(Path.GetFileNameWithoutExtension).OfType<string>().Order().ToList()
        : [];

    /// <summary>Sends every waiting photo. Stops at the first failure and keeps the rest for the next try.</summary>
    public async Task<bool> UploadAsync(Func<string, byte[], Task> upload)
    {
        foreach (var id in Pending())
        {
            if (Read(id) is not { } data) { System.IO.File.Delete(Marker(id)); continue; }
            try { await upload(id, data); }
            catch (Exception) { return false; }
            System.IO.File.Delete(Marker(id));
        }
        return true;
    }
}

public sealed record FitnessPhotoIds([property: JsonPropertyName("ids")] IReadOnlyList<string> Ids);

public sealed partial class FamilyHubApi
{
    public async Task<IReadOnlyList<string>> GetFitnessPhotoIdsAsync(CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<FitnessPhotoIds>(HttpMethod.Get, "/api/fitness/photos", cancellationToken: cancellationToken)).Ids;

    public async Task<byte[]> GetFitnessPhotoAsync(string id, CancellationToken cancellationToken = default)
    {
        using var response = await SendAsync(HttpMethod.Get, "/api/fitness/photos/" + id, null, cancellationToken, background: true);
        await EnsureSuccessAsync(response, cancellationToken);
        return await response.Content.ReadAsByteArrayAsync(cancellationToken);
    }

    public async Task SaveFitnessPhotoAsync(string id, byte[] jpeg, CancellationToken cancellationToken = default)
    {
        using var content = new ByteArrayContent(jpeg);
        content.Headers.ContentType = new("image/jpeg");
        using var response = await SendAsync(HttpMethod.Put, "/api/fitness/photos/" + id, content, cancellationToken);
        await EnsureSuccessAsync(response, cancellationToken);
    }
}
