using Microsoft.Win32;

namespace FamilyHub.App.WinUI;

// familyhub:// links on Windows. The app registers the protocol for the current user each start (it installs per user and
// may move with an update), and a second launch with a link hands it to the running app through a small file.
internal static class WindowsLinks
{
    private static readonly string HandOff = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "FamilyHub Music", "shared-link.txt");

    public static string? FromArguments() => Environment.GetCommandLineArgs().Skip(1)
        .FirstOrDefault(argument => argument.StartsWith("familyhub:", StringComparison.OrdinalIgnoreCase));

    public static void Hand(string link)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(HandOff)!);
            File.WriteAllText(HandOff, link);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    public static void Collect()
    {
        try
        {
            if (!File.Exists(HandOff)) return;
            var link = File.ReadAllText(HandOff);
            File.Delete(HandOff);
            global::FamilyHub.App.Services.GameLinks.Receive(link);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    public static void Register()
    {
        if (Environment.ProcessPath is not { } exe) return;
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\familyhub");
            key.SetValue("", "URL:FamilyHub");
            key.SetValue("URL Protocol", "");
            using var command = key.CreateSubKey(@"shell\open\command");
            var wanted = $"\"{exe}\" \"%1\"";
            if (command.GetValue("") as string != wanted) command.SetValue("", wanted);
        }
        catch (Exception error) when (error is UnauthorizedAccessException or IOException or System.Security.SecurityException) { }
    }
}
