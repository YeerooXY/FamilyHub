using Foundation;

namespace FamilyHub.App;

[Register("AppDelegate")]
public class AppDelegate : MauiUIApplicationDelegate
{
	protected override MauiApp CreateMauiApp() => MauiProgram.CreateMauiApp();

	// Games, Hub and Leaderboard stay upright on iPhone (owner, 13 Dec 2026); everything else follows Info.plist.
	[Export("application:supportedInterfaceOrientationsForWindow:")]
	public UIKit.UIInterfaceOrientationMask SupportedOrientations(UIKit.UIApplication application, UIKit.UIWindow forWindow) =>
		FamilyHub.App.Services.PlayerScreen.Portrait && !FamilyHub.App.Services.PlayerScreen.Playing ? UIKit.UIInterfaceOrientationMask.Portrait : UIKit.UIInterfaceOrientationMask.AllButUpsideDown;
}
