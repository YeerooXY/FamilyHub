using System.Text.RegularExpressions;

namespace MusicPopupHost;

// The fixture page loads exactly the stylesheets and scripts of the app's index.html (8 Dec 2026), so a file the app
// loads only when an area opens is also absent here until AreaStyles loads it. Blazor's own script differs per host.
public static partial class AppAssets
{
    public static readonly string[] Css, Js;

    static AppAssets()
    {
        var html = File.ReadAllText(Path.Combine(Repo(), "clients", "FamilyHub.App", "wwwroot", "index.html"));
        Css = [.. StylesheetPattern().Matches(html).Select(match => match.Groups[1].Value)];
        Js = [.. ScriptPattern().Matches(html).Select(match => match.Groups[1].Value).Where(src => !src.StartsWith("_framework/"))];
    }

    private static string Repo()
    {
        for (var folder = new DirectoryInfo(AppContext.BaseDirectory); folder is not null; folder = folder.Parent)
            if (File.Exists(Path.Combine(folder.FullName, "clients", "FamilyHub.App", "wwwroot", "index.html"))) return folder.FullName;
        throw new InvalidOperationException("Run the fixture inside the FamilyHub checkout.");
    }

    [GeneratedRegex("<link rel=\"stylesheet\" href=\"([^\"]+)\"")]
    private static partial Regex StylesheetPattern();
    [GeneratedRegex("<script src=\"([^\"]+)\"")]
    private static partial Regex ScriptPattern();
}
