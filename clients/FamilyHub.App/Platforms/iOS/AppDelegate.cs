using Foundation;

namespace FamilyHub.App;

[Register("AppDelegate")]
public class AppDelegate : MauiUIApplicationDelegate
{
	protected override MauiApp CreateMauiApp() => MauiProgram.CreateMauiApp();

	// Shared free-play puzzles open familyhub://play/<game>/<code>; other familyhub:// callbacks (SideStore) are only a return to the app.
	public override bool OpenUrl(UIKit.UIApplication application, NSUrl url, NSDictionary options)
	{
		var handled = base.OpenUrl(application, url, options);
		return FamilyHub.App.Services.GameLinks.Receive(url.AbsoluteString) || handled || url.Scheme == "familyhub";
	}

	// Games, Hub and Leaderboard stay upright on iPhone (owner, 13 Dec 2026); everything else follows Info.plist.
	[Export("application:supportedInterfaceOrientationsForWindow:")]
	public UIKit.UIInterfaceOrientationMask SupportedOrientations(UIKit.UIApplication application, UIKit.UIWindow forWindow) =>
		FamilyHub.App.Services.PlayerScreen.Portrait && !FamilyHub.App.Services.PlayerScreen.Playing ? UIKit.UIInterfaceOrientationMask.Portrait : UIKit.UIInterfaceOrientationMask.AllButUpsideDown;
}
