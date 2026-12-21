namespace FamilyHub.App.Components;

/// <summary>
/// The phone's camera for a record photo. Android's web view opens only the gallery for a file field, so the app opens the
/// camera itself. Null where the app has no camera to open (Windows, Mac); the screens then offer only Choose photo. Tests
/// set their own.
/// </summary>
public static class RecordCamera
{
    public static Func<Task<Stream?>>? Take { get; set; } = OperatingSystem.IsAndroid() || OperatingSystem.IsIOS() ? CaptureAsync : null;

    // Null when the lifter closes the camera without a photo, or the device has no camera.
    static async Task<Stream?> CaptureAsync()
    {
        if (!Microsoft.Maui.Media.MediaPicker.Default.IsCaptureSupported) return null;
        var file = await Microsoft.Maui.Media.MediaPicker.Default.CapturePhotoAsync();
        return file is null ? null : await file.OpenReadAsync();
    }
}
