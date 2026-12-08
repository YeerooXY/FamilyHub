using FamilyHub.Client.Core;
using Microsoft.Extensions.Localization;

namespace FamilyHub.App.Components;

/// <summary>Muscle names, ranks and training days in the app's language, shared by the Fitness screens.</summary>
static class FitnessMuscleText
{
    public static string Name(IStringLocalizer text, string muscle) => text[MuscleMap.Find(muscle)?.Name ?? muscle].Value;

    public static string Names(IStringLocalizer text, IEnumerable<string> muscles) => string.Join(", ", muscles.Select(muscle => Name(text, muscle)));

    // "Back" alone is the Back button's text, so the muscle group has its own key.
    public static string Region(IStringLocalizer text, string region) => text[region == "back" ? "Back (muscles)" : char.ToUpperInvariant(region[0]) + region[1..]].Value;

    /// <summary>"Steel II"; the top tier has no division.</summary>
    public static string RankName(IStringLocalizer text, Rank? rank) => rank is null ? text["Not tested"].Value
        : Division(rank) is { Length: > 0 } division ? text[rank.Name + " {0}", division].Value : text[rank.Name].Value;

    /// <summary>The division as a roman numeral, empty for the top tier.</summary>
    public static string Division(Rank rank) => rank.Label[rank.Name.Length..].Trim();

    public static string Ago(IStringLocalizer text, DateTimeOffset? last, DateTimeOffset now) => MuscleView.Days(last, now) switch
    {
        null => text["Not trained yet"].Value,
        0 => text["Today"].Value,
        1 => text["Yesterday"].Value,
        { } days => text["{0} days ago", days].Value
    };

    /// <summary>Why a muscle is in the gaps list.</summary>
    public static string Reason(IStringLocalizer text, MuscleGap gap, MuscleState state, DateTimeOffset now) => gap.Kind switch
    {
        "untested" => text["No strength data yet"].Value,
        "partner" => text["Behind {0}", Name(text, gap.Partner!).ToLowerInvariant()].Value,
        "behind" => text["Behind your overall level"].Value,
        _ => text["Not trained for {0} days", MuscleView.Days(state.LastTrained, now) ?? 0].Value
    };
}
