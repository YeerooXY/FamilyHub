using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

public partial class DailyWordle
{
    private ElementReference menuDialog;
    // The menu, the family list and the help may be tapped before the script that opens them has loaded. The first drawing opens them then.
    private Func<Task>? earlyTap;

    // Each choice closes the menu first; what it opens gives the focus back to the menu button.
    private async Task OpenMenu()
    {
        if (module is null) earlyTap = OpenMenu;
        else await module.InvokeVoidAsync("open", menuDialog, "dw-menu-open");
    }
}
