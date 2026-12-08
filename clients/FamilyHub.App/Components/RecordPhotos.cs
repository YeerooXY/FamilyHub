using FamilyHub.App.Services;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

/// <summary>
/// Record photos for the Records screens. Photos waiting on this device are sent first; a photo found only on the server is
/// fetched once and kept here, so it opens offline afterwards.
/// </summary>
public sealed class RecordPhotos(MusicSession session)
{
    readonly FitnessPhotos store = FitnessLocal.Photos(session);
    readonly Dictionary<string, string?> urls = [];
    HashSet<string> online = [];
    Task? synced;

    public Task Sync() => synced ??= SyncOnce();

    async Task SyncOnce()
    {
        if (session.Api is not { } api) return;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await store.UploadAsync((id, data) => api.SaveFitnessPhotoAsync(id, data, timeout.Token));
            online = [.. await api.GetFitnessPhotoIdsAsync(timeout.Token)];
        }
        catch (Exception reportError) { session.Report("fitness", "photo_sync_failed", reportError); }
    }

    /// <summary>The photo for the record set at this second, as a data URL, or null when there is none.</summary>
    public async Task<string?> Url(string exercise, DateTimeOffset at)
    {
        var id = FitnessPhotos.Id(exercise, at);
        if (urls.TryGetValue(id, out var known)) return known;
        var data = store.Read(id);
        if (data is null && online.Contains(id) && session.Api is { } api)
        {
            try { data = await api.GetFitnessPhotoAsync(id); store.Cache(id, data); }
            catch (Exception reportError) { session.Report("fitness", "photo_load_failed", reportError); }
        }
        return urls[id] = data is null ? null : "data:image/jpeg;base64," + Convert.ToBase64String(data);
    }
}
