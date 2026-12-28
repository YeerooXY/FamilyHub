using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

public partial class DailyWordle
{
    private ElementReference menuDialog;

    // Each choice closes the menu first; what it opens gives the focus back to the menu button.
    private async Task OpenMenu()
    {
        if (module is not null) await module.InvokeVoidAsync("open", menuDialog, "dw-menu-open");
    }
}
