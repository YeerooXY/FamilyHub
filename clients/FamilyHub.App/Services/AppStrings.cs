using System.Globalization;
using System.Resources;
using System.Text.Json;
using FamilyHub.Client.Core;
using Microsoft.Extensions.Localization;

namespace FamilyHub.App.Services;

public sealed class AppStrings(string preferredLanguage = "en", CultureInfo? deviceCulture = null) : IStringLocalizer
{
    internal const string PreferenceKey = "app-language";
    private static readonly ResourceManager Resources = new("FamilyHub.App.Resources.Strings", typeof(AppStrings).Assembly);
    // The compiled resources keep one of two keys that differ only in capitals ("Days left", "days left"), so Hungarian
    // is read from the exported catalogue (scripts/export-strings.py; tests/test_strings_export.py keeps it current).
    private static readonly Lazy<Dictionary<string, string>> HungarianTexts = new(() =>
    {
        using var stream = typeof(AppStrings).Assembly.GetManifestResourceStream("FamilyHub.Strings.Hungarian")!;
        using var catalogue = JsonDocument.Parse(stream);
        return catalogue.RootElement.EnumerateObject().ToDictionary(text => text.Name, text => text.Value.GetString()!, StringComparer.Ordinal);
    });
    private readonly string deviceLanguage = deviceCulture?.TwoLetterISOLanguageName == "hu" ? "hu" : "en";

    public string Preference { get; private set; } = Normalize(preferredLanguage);
    public string Language => Preference == "" ? deviceLanguage : Preference;
    public bool Hungarian => Language == "hu";
    public CultureInfo Culture => Hungarian ? CultureInfo.GetCultureInfo("hu-HU") : CultureInfo.CurrentCulture;

    internal void Save(string? value)
    {
        var preference = Normalize(value);
        Preferences.Default.Set(PreferenceKey, preference);
        Preference = preference;
    }

    private static string Normalize(string? value) => value is "en" or "hu" ? value : "";

    internal string ServerError(FamilyHubApiException error, string fallback)
    {
        if (Hungarian && error.ErrorCode is { } code)
        {
            var entry = this["Error." + code];
            if (!entry.ResourceNotFound) return entry.Value;
        }
        return fallback;
    }

    public LocalizedString this[string name]
    {
        get
        {
            var value = Hungarian && HungarianTexts.Value.TryGetValue(name, out var hungarian) ? hungarian
                : Resources.GetString(name, CultureInfo.InvariantCulture);
            return new(name, value ?? name, value is null);
        }
    }

    public LocalizedString this[string name, params object[] arguments]
    {
        get
        {
            var entry = this[name];
            return new(name, string.Format(Culture, entry.Value, arguments), entry.ResourceNotFound);
        }
    }

    public IEnumerable<LocalizedString> GetAllStrings(bool includeParentCultures)
    {
        var english = Resources.GetResourceSet(CultureInfo.InvariantCulture, true, false)?.Cast<System.Collections.DictionaryEntry>().Select(entry => (string)entry.Key) ?? [];
        var keys = !Hungarian ? english : includeParentCultures ? HungarianTexts.Value.Keys.Union(english) : HungarianTexts.Value.Keys;
        return keys.Select(key => this[key]);
    }
}
