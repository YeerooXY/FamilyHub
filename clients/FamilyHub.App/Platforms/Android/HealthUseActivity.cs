using Android.App;
using Android.Content;
using Android.OS;
using FamilyHub.App.Services;

namespace FamilyHub.App;

/// <summary>
/// What FamilyHub does with the heart rate, in the app's language. Health Connect opens it from its own dialog and settings, and
/// refuses an app that has no such page.
/// </summary>
[Activity(Exported = true, Permission = "android.permission.START_VIEW_PERMISSION_USAGE", Theme = "@android:style/Theme.Translucent.NoTitleBar")]
[IntentFilter(["android.intent.action.VIEW_PERMISSION_USAGE"], Categories = ["android.intent.category.HEALTH_PERMISSIONS"])]
public class HealthUseActivity : Activity
{
    protected override void OnCreate(Bundle? savedInstanceState)
    {
        base.OnCreate(savedInstanceState);
        var texts = IPlatformApplication.Current!.Services.GetRequiredService<AppStrings>();
        string[] says =
        [
            "FamilyHub reads the heart rate your watch measured during your workouts and saves it with them. It uses no other times and no other health data.",
            "In the app only you can see it. It is kept on your family's server.",
            "To stop, open Fitness, Settings, Devices and disconnect Health Connect."
        ];
        new AlertDialog.Builder(this, global::Android.Resource.Style.ThemeDeviceDefaultDialogAlert)
            .SetTitle(texts["Heart rate"].Value)!
            .SetMessage(string.Join("\n\n", says.Select(text => texts[text].Value)))!
            .SetPositiveButton(texts["Close"].Value, (_, _) => Finish())!
            .SetOnCancelListener(new Leave(this))!
            .Show();
    }

    private sealed class Leave(Activity page) : Java.Lang.Object, IDialogInterfaceOnCancelListener
    {
        public void OnCancel(IDialogInterface? dialog) => page.Finish();
    }
}
