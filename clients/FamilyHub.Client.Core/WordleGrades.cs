namespace FamilyHub.Client.Core;

/// <summary>One graded guess: how many words were possible before and after it, and a clearly better word when there was one.</summary>
public sealed record WordleGrade(string Kind, int From, int To, string? Better = null);

/// <summary>
/// The badges of a finished Wordle board. A win is graded by the odds it beat, any other guess by how many words it left, and a
/// guess that left many is marked down only when another word would have done clearly better. The server grades by the same rules
/// (music_web/wordgame/wordle_rules.py); tests/fixtures/wordle-grades.json holds both to the same badges.
/// </summary>
public sealed class WordleGrades(IReadOnlySet<string> everyday, IEnumerable<string> accepted)
{
    private const int MaxGuesses = 6, AllRight = 242, Sample = 256;
    // What a guess may cost on average against the best word for that moment, in guesses: a solid choice, a fair one, a weak one.
    private const double Solid = 0.25, Fair = 0.4, Weak = 0.65;
    private static readonly HashSet<string> BookOpeners = ["adieu", "arise", "crate", "raise", "slate", "stare", "trace"];
    // Family words with their own badge whenever they are guessed (owner, 13 Dec 2026).
    private static readonly HashSet<string> FamilyWords = ["bangi", "donut", "zebra", "ebony"];
    private readonly List<string> words = [.. accepted.Distinct().Order(StringComparer.Ordinal)];

    /// <summary>The colours of a guess as one number: grey 0, yellow 1 and green 2, first letter first.</summary>
    public static int Colours(string guess, string answer)
    {
        Span<sbyte> spare = stackalloc sbyte[26];
        spare.Clear();
        for (var i = 0; i < 5; i++) if (guess[i] != answer[i]) spare[answer[i] - 'a']++;
        var colours = 0;
        for (var i = 0; i < 5; i++)
            colours = colours * 3 + (guess[i] == answer[i] ? 2 : spare[guess[i] - 'a']-- > 0 ? 1 : 0);
        return colours;
    }

    /// <summary>The same number for the marks of a shown row.</summary>
    public static int Colours(IEnumerable<string> marks) =>
        marks.Aggregate(0, (sum, mark) => sum * 3 + (mark == "correct" ? 2 : mark == "present" ? 1 : 0));

    /// <summary>Grades a finished board. The answer adds a special day's word to the list; opener is the first word the app picked for the family.</summary>
    public WordleGrade[] Grade(IReadOnlyList<(string Word, int Colours)> guesses, string? answer, string? opener = null)
    {
        var pool = Pool(answer);
        var hard = HardModeClues(guesses);
        var grades = new WordleGrade[guesses.Count];
        for (var row = 0; row < grades.Length; row++)
        {
            var (word, colours) = guesses[row];
            var after = pool.Where(other => Colours(word, other) == colours).ToList();
            var (kind, better) = colours == AllRight ? (Win(pool.Count), null) : Miss(pool, word, colours, after.Count, MaxGuesses - row, hard?[row], opener);
            grades[row] = new(kind, pool.Count, colours == AllRight ? 0 : after.Count, better);
            pool = after;
        }
        return grades;
    }

    /// <summary>The words that still fitted every clue after these guesses, in alphabetical order: the ones people know, then the rare ones.</summary>
    public (string[] Common, string[] Rare) Possible(IEnumerable<(string Word, int Colours)> guesses, string? answer)
    {
        var pool = guesses.Aggregate(Pool(answer), (left, guess) => left.FindAll(word => Colours(guess.Word, word) == guess.Colours));
        // The day's answer counts as a word people know, or it would hide among the rare ones.
        bool Known(string word) => word == answer || everyday.Contains(word);
        return ([.. pool.Where(Known)], [.. pool.Where(word => !Known(word))]);
    }

    private List<string> Pool(string? answer)
    {
        var pool = words;
        if (answer is not null && pool.BinarySearch(answer, StringComparer.Ordinal) is < 0 and var at) (pool = [.. pool]).Insert(~at, answer);
        return pool;
    }

    // Most solves come from 5-20 words left; more than 20 is a lucky hit and more than 200 one of the luckiest there is.
    private static string Win(int count) => count > 200 ? "legendary" : count > 20 ? "brilliant" : count > 5 ? "great" : "best";

    private (string Kind, string? Better) Miss(List<string> pool, string guess, int colours, int left, int turns, Clues? clues, string? opener)
    {
        if (FamilyWords.Contains(guess)) return (guess, null);
        var count = pool.Count;
        if (count == 1) return (turns > 1 ? "miss" : "blunder", pool[0]);
        var possible = pool.BinarySearch(guess, StringComparer.Ordinal) >= 0;
        if (possible && CoinFlip(pool)) return ("dice", null);
        if (turns == 1) return (possible ? "unlucky" : "blunder", null);
        var share = left / (double)count;
        if (count >= 1000 && (left < 10 || share <= 0.015)) return ("brilliant", null);
        // ADOBE for ABODE: every letter was right and only the order was not.
        if (possible && AllLetters(colours)) return ("unlucky", null);
        // TRACK left one word of 154 and settled the game (owner, 26 Dec 2026).
        if (count >= 20 && left == 1) return ("brilliant", null);
        if (turns == MaxGuesses && BookOpeners.Contains(guess) && share > 0.06) return ("book", null);
        if (share <= 0.06) return ("excellent", null);
        if (share <= 0.15 || left == 1) return ("good", null);
        // The app picks the family's first word, so nobody is marked down for playing it.
        if (turns == MaxGuesses && guess == opener) return ("opener", null);
        var (lost, better) = LostGuesses(guess, pool, clues);
        if (left == count) return ("blunder", better);
        if (lost <= Solid) return (share <= 0.35 ? "good" : "unlucky", null);
        if (lost <= Fair || share <= 0.35) return ("inaccuracy", better);
        return (possible || lost <= Weak || share <= 0.6 ? "mistake" : "blunder", better);
    }

    /// <summary>The words still possible differ in one place only (DIVER, RIVER, LIVER): picking any of them is a roll of the dice.</summary>
    private static bool CoinFlip(List<string> words) =>
        words.Count is >= 2 and <= 26 && Enumerable.Range(0, 5).Count(i => words.TrueForAll(word => word[i] == words[0][i])) >= 4;

    private static bool AllLetters(int colours)
    {
        for (var i = 0; i < 5; i++, colours /= 3) if (colours % 3 == 0) return false;
        return true;
    }

    // How many more guesses a careful player needs with this many words left, measured on real games.
    private static double GuessesToGo(double left) => left <= 1 ? 1 : left <= 2 ? 1.5 : 1.6 + 0.19 * Math.Log2(left);

    // How many guesses this one and the rest take on average when each of the words is as likely to be the answer.
    // A regular sample keeps the first guesses, with thousands of words left, quick.
    private static double ExpectedGuesses(string guess, List<string> words)
    {
        Span<int> groups = stackalloc int[AllRight + 1];
        groups.Clear();
        int step = Math.Max(1, (words.Count + Sample - 1) / Sample), sampled = 0;
        for (var i = 0; i < words.Count; i += step, sampled++) groups[Colours(guess, words[i])]++;
        var total = 0.0;
        for (var i = 0; i < AllRight; i++)
            if (groups[i] > 0) total += groups[i] * GuessesToGo(groups[i] * words.Count / (double)sampled);
        return 1 + total / sampled;
    }

    // How many guesses this one cost on average against the best everyday word, and that word. Playing only for the words people
    // know is as fair as counting every accepted word, so the milder count is used.
    private (double Lost, string? Better) LostGuesses(string guess, List<string> pool, Clues? clues)
    {
        (double Lost, string? Better) milder = (0, null);
        foreach (var words in new[] { pool, pool.FindAll(everyday.Contains) })
        {
            if (words.Count == 0 || BestEverydayGuess(words, clues) is not { } best) continue;
            var lost = Math.Round(ExpectedGuesses(guess, words) - best.Cost, 6);
            if (milder.Better is null || lost < milder.Lost || lost == milder.Lost && string.CompareOrdinal(best.Word, milder.Better) < 0)
                milder = (lost, best.Word);
        }
        return milder;
    }

    private (double Cost, string Word)? BestEverydayGuess(List<string> words, Clues? clues)
    {
        var letters = new int[26];
        foreach (var word in words)
            for (var i = 0; i < 5; i++)
                if (word.IndexOf(word[i]) == i) letters[word[i] - 'a']++;
        int Weight(string word)
        {
            var weight = 0;
            for (var i = 0; i < 5; i++) if (word.IndexOf(word[i]) == i) weight += letters[word[i] - 'a'];
            return weight;
        }
        var shortlist = everyday.Where(word => clues is null || clues.Allow(word))
            .OrderByDescending(Weight).ThenBy(word => word, StringComparer.Ordinal).Take(96).ToHashSet();
        if (words.Count <= Sample) shortlist.UnionWith(words.Where(everyday.Contains));
        var possible = words.ToHashSet();
        return shortlist.Count == 0 ? null : shortlist.Select(word => (Cost: Math.Round(ExpectedGuesses(word, words), 9), Word: word))
            .OrderBy(option => option.Cost).ThenBy(option => !possible.Contains(option.Word)).ThenBy(option => option.Word, StringComparer.Ordinal).First();
    }

    /// <summary>What hard mode makes a guess use again: each green in its place and every letter found, as often as it was found.</summary>
    private sealed record Clues(string Greens, int[] Found)
    {
        public bool Allow(string word)
        {
            Span<int> counts = stackalloc int[26];
            counts.Clear();
            for (var i = 0; i < 5; i++)
            {
                if (Greens[i] != '.' && Greens[i] != word[i]) return false;
                counts[word[i] - 'a']++;
            }
            for (var i = 0; i < 26; i++) if (counts[i] < Found[i]) return false;
            return true;
        }

        public Clues With(string guess, int colours)
        {
            var greens = Greens.ToCharArray();
            var found = new int[26];
            for (var i = 4; i >= 0; i--, colours /= 3)
            {
                if (colours % 3 == 2) greens[i] = guess[i];
                if (colours % 3 != 0) found[guess[i] - 'a']++;
            }
            for (var i = 0; i < 26; i++) found[i] = Math.Max(found[i], Found[i]);
            return new(new(greens), found);
        }
    }

    // The clues before each guess when the whole game kept to the hard-mode rules; only then are guesses compared with words those rules allow.
    private static List<Clues>? HardModeClues(IReadOnlyList<(string Word, int Colours)> guesses)
    {
        var clues = new Clues(".....", new int[26]);
        var history = new List<Clues>();
        foreach (var (word, colours) in guesses)
        {
            if (!clues.Allow(word)) return null;
            history.Add(clues);
            clues = clues.With(word, colours);
        }
        return history;
    }
}
