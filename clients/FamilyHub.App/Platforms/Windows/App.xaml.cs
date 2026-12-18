using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;

// To learn more about WinUI, the WinUI project structure,
// and more about our project templates, see: http://aka.ms/winui-project-info.

namespace FamilyHub.App.WinUI;

/// <summary>
/// Provides application-specific behavior to supplement the default Application class.
/// </summary>
public partial class App : MauiWinUIApplication
{
	[STAThread]
	private static void Main()
	{
		using var activation = new EventWaitHandle(false, EventResetMode.AutoReset, "FamilyHub.Music.Activate");
		using var instance = new Mutex(false, "FamilyHub.Music.Instance", out var firstInstance);
		var link = WindowsLinks.FromArguments();
		if (!firstInstance)
		{
			// A shared puzzle link opened while the app runs: the running app picks it up when it comes to the front.
			if (link is not null) WindowsLinks.Hand(link);
			// Only the process the user just started may bring a window to the front. Hand that right to the
			// running app, or Windows only flashes its taskbar button and a second launch looks like nothing happened.
			AllowSetForegroundWindow(AsfwAny);
			activation.Set();
			return;
		}

		WinRT.ComWrappersSupport.InitializeComWrappers();
		if (link is not null) global::FamilyHub.App.Services.GameLinks.Receive(link);
		_ = Task.Run(WindowsLinks.Register);
		RegisteredWaitHandle? activationWait = null;
		try
		{
			Microsoft.UI.Xaml.Application.Start(_ =>
			{
				var dispatcher = DispatcherQueue.GetForCurrentThread();
				SynchronizationContext.SetSynchronizationContext(new DispatcherQueueSynchronizationContext(dispatcher));
				new App();
				activationWait = ThreadPool.RegisterWaitForSingleObject(activation, (_, _) =>
					dispatcher.TryEnqueue(() => { ActivateWindow(); WindowsLinks.Collect(); }), null, Timeout.Infinite, false);
			});
		}
		finally
		{
			activationWait?.Unregister(null);
			try { global::FamilyHub.App.Services.MovieNotifications.CloseWindows(); } catch (Exception) { }
		}
	}

	private const int AsfwAny = -1;
	[System.Runtime.InteropServices.DllImport("user32.dll")]
	private static extern bool AllowSetForegroundWindow(int processId);

	internal static void ActivateWindow()
	{
		if (Microsoft.Maui.Controls.Application.Current?.Windows.FirstOrDefault()?.Handler?.PlatformView
			is Microsoft.UI.Xaml.Window window)
		{
			if (window.AppWindow.Presenter is OverlappedPresenter { State: OverlappedPresenterState.Minimized } presenter)
				presenter.Restore();
			window.AppWindow.MoveInZOrderAtTop();
			window.Activate();
		}
	}

	/// <summary>
	/// Initializes the WinUI application for the primary instance.
	/// </summary>
	public App()
	{
		global::FamilyHub.App.WindowsCrashDiagnostics.Start();
		this.InitializeComponent();
		// The window layer reported only a system DLL for crashes since 2.2.1; keep the managed cause.
		UnhandledException += (_, args) => global::FamilyHub.App.WindowsCrashDiagnostics.Capture(args.Exception, "WinUI");
	}

	protected override MauiApp CreateMauiApp() => MauiProgram.CreateMauiApp();
}

