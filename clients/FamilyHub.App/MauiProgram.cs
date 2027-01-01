using Microsoft.Extensions.Logging;
using CommunityToolkit.Maui;
using FamilyHub.App.Services;
#if WINDOWS
using Microsoft.Maui.LifecycleEvents;
#endif

namespace FamilyHub.App;

public static class MauiProgram
{
	public static MauiApp CreateMauiApp()
	{
		var builder = MauiApp.CreateBuilder();
		builder
			.UseMauiApp<App>()
            // FamilyHub runs its own Android media session and playback service (PlaybackControls),
            // which offers Next and Previous; the toolkit's one-song notification stays off.
            .UseMauiCommunityToolkitMediaElement(isAndroidForegroundServiceEnabled: false)
			.ConfigureFonts(fonts =>
			{
				fonts.AddFont("OpenSans-Regular.ttf", "OpenSansRegular");
			});

#if ANDROID || IOS
        builder.ConfigureMauiHandlers(handlers =>
            handlers.AddHandler<CommunityToolkit.Maui.Views.MediaElement, LocalAudioHandler>());
#endif
		builder.Services.AddMauiBlazorWebView();
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddSingleton(_ => new AppStrings(Preferences.Default.Get(AppStrings.PreferenceKey, ""),
            System.Globalization.CultureInfo.CurrentUICulture));
        builder.Services.AddSingleton<Microsoft.Extensions.Localization.IStringLocalizer>(services => services.GetRequiredService<AppStrings>());
        builder.Services.AddSingleton<PerformanceReporter>();
        builder.Services.AddSingleton(services =>
        {
            var reporter = services.GetRequiredService<PerformanceReporter>();
            var session = new MusicSession(reporter.RecordRequest);
            reporter.Attach(session);
            return session;
        });
        builder.Services.AddSingleton(_ => new FeedbackDrafts(Path.Combine(FileSystem.AppDataDirectory, "feedback-drafts")));
        builder.Services.AddSingleton(_ => new FamilyHub.Client.Core.PublicAppReleases(
            new HttpClient(new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false }) { MaxResponseContentBufferSize = 2 << 20 }));
        builder.Services.AddSingleton<MusicPlayer>();
        builder.Services.AddSingleton<UploadQueue>();
        builder.Services.AddSingleton<MovieSaves>();
        builder.Services.AddSingleton<PlaylistSaves>();
        builder.Services.AddSingleton<PlaybackConnection>();
        builder.Services.AddSingleton<RemoteControls>();
        builder.Services.AddSingleton<PlaybackDevicePoll>();
        builder.Services.AddSingleton<PlaybackBell>();
        builder.Services.AddSingleton<PlaybackLink>();
#if WINDOWS
        builder.Services.AddSingleton<DiscordPresence>();
        // MAUI shows its own title row again when the window style changes; hide it in the same message.
        builder.ConfigureLifecycleEvents(events => events.AddWindows(windows =>
            windows.OnPlatformMessage((window, args) => WindowsWindowChrome.OnPlatformMessage(window, args.MessageId, args.WParam))));
#endif
#if ANDROID || IOS
        builder.Services.AddSingleton<FamilyHub.Client.Core.ITreadmillTransport, BleTreadmillTransport>();
        builder.Services.AddSingleton(services => new FamilyHub.Client.Core.TreadmillSession(services.GetRequiredService<FamilyHub.Client.Core.ITreadmillTransport>()));
        builder.Services.AddSingleton<FamilyHub.Client.Core.IHeartRateTransport, BleHeartRateTransport>();
        builder.Services.AddSingleton(services => new FamilyHub.Client.Core.HeartRateSession(services.GetRequiredService<FamilyHub.Client.Core.IHeartRateTransport>()));
#endif
#if ANDROID
        if (OperatingSystem.IsAndroidVersionAtLeast(34) && HealthConnect.Find() is { } health) builder.Services.AddSingleton(health);
        builder.Services.AddSingleton<FamilyHub.Client.Core.PhoneVolume, AndroidVolume>();
#endif
        builder.Services.AddSingleton<ListenTogether>();
        builder.Services.AddSingleton<IPlaceFinder, DevicePlaceFinder>();
        builder.Services.AddSingleton<MainPage>();

#if DEBUG
		builder.Services.AddBlazorWebViewDeveloperTools();
		builder.Logging.AddDebug();
#endif

		return builder.Build();
	}
}
