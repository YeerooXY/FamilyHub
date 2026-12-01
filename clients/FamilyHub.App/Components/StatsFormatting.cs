using System.Globalization;
using FamilyHub.App.Services;
using Microsoft.Extensions.Localization;

namespace FamilyHub.App.Components;

internal static class StatsFormatting
{
    public static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    public static string Aria(bool value) => value ? "true" : "false";
    public static string Usd(double value) => "$" + value.ToString("N2", Inv);
    public static string Huf(double value) => value.ToString("N0", Inv);
    public static string Percent(double? value) => value is { } share ? share.ToString("0%", Inv) : "—";

    public static string Duration(IStringLocalizer localizer, double seconds)
    {
        var total = (long)Math.Max(0, seconds);
        return total >= 3600 ? localizer["{0} h {1} min", total / 3600, total % 3600 / 60].Value
            : total >= 60 ? localizer["{0} min", total / 60].Value
            : localizer["{0} s", total].Value;
    }

    public static string ExactDuration(IStringLocalizer localizer, double seconds)
    {
        // Whole minutes read well; seconds only matter below an hour.
        var total = (long)Math.Round(Math.Max(0, seconds));
        if (total >= 3600) return localizer["{0} h {1} min", total / 3600, total % 3600 / 60].Value;
        return total >= 60 ? localizer["{0} min {1} s", total / 60, total % 60].Value : localizer["{0} s", total].Value;
    }

    public static string DayLabel(AppStrings language, string day) =>
        DateTime.TryParse(day, Inv, DateTimeStyles.None, out var date)
            ? date.ToString(language.Hungarian ? "MMM d." : "d MMM", language.Culture)
            : day;

    public static string ExactDay(AppStrings language, string day) =>
        DateTime.TryParse(day, Inv, DateTimeStyles.None, out var date)
            ? date.ToString(language.Hungarian ? "yyyy. MMM d." : "d MMM yyyy", language.Culture)
            : day;

    public static string Bytes(long bytes)
    {
        string[] units = ["B", "KB", "MB", "GB", "TB"];
        var value = (double)Math.Max(0, bytes);
        var unit = 0;
        while (value >= 1024 && unit < units.Length - 1)
        {
            value /= 1024;
            unit++;
        }
        return unit == 0 ? $"{value:0} B" : $"{value.ToString("0.0", Inv)} {units[unit]}";
    }

    public static string Label(string text) =>
        string.IsNullOrWhiteSpace(text) ? "" : char.ToUpperInvariant(text[0]) + text[1..].Replace('_', ' ').Replace('-', ' ');
}
