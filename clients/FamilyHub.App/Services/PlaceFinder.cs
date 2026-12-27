namespace FamilyHub.App.Services;

/// <summary>Where this device is, for the shops nearby. Problem says why there is no answer: "denied", "off" or "failed".</summary>
public sealed record FoundPlace(double Latitude, double Longitude, string? Problem = null);

public interface IPlaceFinder
{
    /// <param name="ask">False only uses a permission that was given before, so nothing pops up.</param>
    Task<FoundPlace> FindAsync(bool ask, CancellationToken cancellationToken = default);
}

/// <summary>The rough position is enough for a shop, and it goes to the family's own server only.</summary>
public sealed class DevicePlaceFinder : IPlaceFinder
{
    public async Task<FoundPlace> FindAsync(bool ask, CancellationToken cancellationToken = default)
    {
        try
        {
            var allowed = await MainThread.InvokeOnMainThreadAsync(async () =>
            {
                var status = await Permissions.CheckStatusAsync<Permissions.LocationWhenInUse>();
                if (status != PermissionStatus.Granted && ask) status = await Permissions.RequestAsync<Permissions.LocationWhenInUse>();
                return status is PermissionStatus.Granted or PermissionStatus.Restricted; // iOS calls an approximate position restricted
            });
            if (!allowed) return new(0, 0, "denied");
            var last = await Geolocation.Default.GetLastKnownLocationAsync();
            if (last is not null && DateTimeOffset.UtcNow - last.Timestamp < TimeSpan.FromMinutes(20)) return new(last.Latitude, last.Longitude);
            var now = await Geolocation.Default.GetLocationAsync(new(GeolocationAccuracy.Low, TimeSpan.FromSeconds(10)), cancellationToken) ?? last;
            return now is null ? new(0, 0, "failed") : new(now.Latitude, now.Longitude);
        }
        catch (PermissionException) { return new(0, 0, "denied"); }
        catch (FeatureNotEnabledException) { return new(0, 0, "off"); }
        catch (Exception problem) when (problem is not OperationCanceledException) { return new(0, 0, "failed"); }
    }
}
