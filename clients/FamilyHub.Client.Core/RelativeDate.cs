using System.Globalization;

namespace FamilyHub.Client.Core;

public static class RelativeDate
{
    // Returns "" for missing or unparseable input so the cell stays blank.
    // phrase(key, count) turns an English key such as "{0} minutes ago" into the interface language.
    public static string Describe(string? value, DateTimeOffset now, Func<string, int, string>? phrase = null) =>
        TryParse(value, out var date) ? Describe(date, now, phrase) : "";

    // Exact local date and time for the cell tooltip; null omits the attribute.
    public static string? Exact(string? value) =>
        TryParse(value, out var date) ? date.ToLocalTime().ToString("f", CultureInfo.CurrentCulture) : null;

    public static string Describe(DateTimeOffset date, DateTimeOffset now, Func<string, int, string>? phrase = null)
    {
        phrase ??= (key, count) => string.Format(CultureInfo.InvariantCulture, key, count);
        string Ago(int count, string unit) => phrase(count == 1 ? "{0} " + unit + " ago" : "{0} " + unit + "s ago", count);
        var elapsed = now - date;
        // Future dates (clock skew) read as Just now.
        if (elapsed < TimeSpan.FromMinutes(1)) return phrase("Just now", 0);
        if (elapsed.TotalMinutes < 60) return Ago((int)elapsed.TotalMinutes, "minute");
        if (elapsed.TotalHours < 24) return Ago((int)elapsed.TotalHours, "hour");
        var days = (int)elapsed.TotalDays;
        if (days < 7) return Ago(days, "day");
        if (days < 30) return Ago(days / 7, "week");
        if (days < 365) return Ago(Math.Min(days / 30, 12), "month");
        return Ago(days / 365, "year");
    }

    private static bool TryParse(string? value, out DateTimeOffset date) =>
        DateTimeOffset.TryParse(value, out date);
}
