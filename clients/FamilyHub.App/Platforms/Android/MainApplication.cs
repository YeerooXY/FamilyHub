using Android.App;
using Android.Runtime;

namespace FamilyHub.App;

[Application]
public class MainApplication : MauiApplication
{
	public MainApplication(IntPtr handle, JniHandleOwnership ownership)
		: base(handle, ownership)
	{
	}

	protected override MauiApp CreateMauiApp() => MauiProgram.CreateMauiApp();

	public override void OnCreate()
	{
		AndroidExitDiagnostics.Start(this);
		AndroidNetworkLog.Start(this);
		base.OnCreate();
	}
}
