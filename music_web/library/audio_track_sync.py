"""Estimate audio synchronization from signal features."""
from functools import lru_cache
from itertools import accumulate
from statistics import median
import cmath
import math


@lru_cache(maxsize=8)
def fft_plan(size):
    bits = size.bit_length() - 1
    order = [0] * size
    for i in range(1, size):
        order[i] = (order[i >> 1] >> 1) | ((i & 1) << (bits - 1))
    roots = [cmath.exp(-2j * math.pi * i / size) for i in range(size // 2)]
    return order, roots


def fft(values, size, inverse=False):
    order, roots = fft_plan(size)
    result = [values[i] if i < len(values) else 0j for i in order]
    width = 2
    while width <= size:
        half = width // 2
        weights = roots[::size // width]
        if inverse:
            weights = [weight.conjugate() for weight in weights]
        for start in range(0, size, width):
            for index, weight in enumerate(weights, start):
                left, right = result[index], result[index + half] * weight
                result[index], result[index + half] = left + right, left - right
        width <<= 1
    return result


def convolution(signal, template):
    size = 1 << (len(signal) + len(template) - 2).bit_length()
    try:
        import numpy as np
    except ImportError:
        signal_fft, template_fft = fft(signal, size), fft(template, size)
        products = [a * b for a, b in zip(signal_fft, template_fft)]
        result = fft(products, size, inverse=True)
        return [value.real / size for value in result[len(template) - 1:len(signal)]]
    result = np.fft.irfft(np.fft.rfft(signal, size) * np.fft.rfft(template, size), size)
    return result[len(template) - 1:len(signal)]


def audio_features(samples, smooth):
    """One loudness value per hundredth of a second, from 8 kHz samples."""
    try:
        import numpy as np
    except ImportError:
        frames = zip(*[iter(samples)] * 80)
        levels = [math.log1p(math.sqrt(sum(value * value for value in frame) / 80) / 32) for frame in frames]
    else:
        levels, count = [], len(samples) // 80
        for start in range(0, count, 6000):  # a minute at a time keeps a long film out of memory
            frames = np.frombuffer(samples, np.int16, min(6000, count - start) * 80, start * 160).reshape(-1, 80).astype(float)
            levels += np.log1p(np.sqrt((frames * frames).mean(1)) / 32).tolist()
    if smooth and len(levels) >= 11:
        sums = list(accumulate(levels, initial=0.))
        return [(sums[min(len(levels), i + 6)] - sums[max(0, i - 5)]) / 11 for i in range(len(levels))]
    return levels


def estimate_sync(target_pcm, source_pcm, less_certain=False):
    """Estimate source time = target time * speed + intercept, using five local FFT matches."""
    return match_features(audio_features(target_pcm, less_certain),
                          audio_features(source_pcm, less_certain), less_certain)


RATE = 100
CHECKS = 16


def best_lag(target, source, start, window, speed, intercept, radius):
    """Where the source repeats this window of the film: how far from the expected place, and how alike (0 to 1)."""
    original = target[start:start + window]
    stretched = []
    for index in range(round(window * speed)):
        sample = min(index / speed, len(original) - 1)
        lower, upper = int(sample), min(int(sample) + 1, len(original) - 1)
        stretched.append(original[lower] + (sample - lower) * (original[upper] - original[lower]))
    mean = sum(stretched) / len(stretched)
    stretched = [value - mean for value in stretched]
    predicted = round(start * speed + intercept)
    size = len(stretched)
    lo, hi = max(0, predicted - radius), min(len(source), predicted + radius + size)
    segment = source[lo:hi]
    norm = math.sqrt(sum(value * value for value in stretched))
    if len(segment) < size or norm < .015 * math.sqrt(size):
        return 0., 0.
    numerator = convolution(segment, stretched[::-1])
    sums = list(accumulate(segment, initial=0.))
    squares = list(accumulate((value ** 2 for value in segment), initial=0.))
    best, lag = 0., 0.
    for index, dot in enumerate(numerator):
        power = squares[index + size] - squares[index] - (sums[index + size] - sums[index]) ** 2 / size
        score = dot / (math.sqrt(max(power, 1e-8)) * norm)
        if score > best:
            best, lag = min(1., float(score)), lo + index - start * speed - intercept
    return lag, best


def confirm(target, source, speed, intercept):
    """True when many places of the film, each on its own, find the same offset again.

    A film and its dub share their music and effects, so each place agrees within a few hundredths of a second, also in
    another language. A different cut agrees only up to the cut, and chance only about once in twenty places."""
    window = min(20 * RATE, len(target) // 7)
    first = max(0, math.ceil(-intercept / speed))
    last = min(len(target), int((len(source) - intercept) / speed)) - window
    if last - first < CHECKS * RATE or last + window - first < .9 * len(target):
        return False  # too short to tell, or the other copy lacks a part of the film
    places = [best_lag(target, source, round(first + (last - first) * i / (CHECKS - 1)), window, speed, intercept, 3 * RATE)
              for i in range(CHECKS)]
    agree = [abs(lag) <= .15 * RATE and score >= .3 for lag, score in places if score]
    return (len(agree) >= CHECKS * .6 and sum(agree) >= len(agree) * .75
            and not any(not one and not other for one, other in zip(agree, agree[1:])))


def match_features(target, source, less_certain):
    rate = RATE
    if min(len(target), len(source)) < 8 * rate:
        raise ValueError('The audio is too short to match.')
    window = min(20 * rate, len(target) // 7)
    span = min(len(target), int(len(source) / 1.05))
    points = [round(window / 2 + i * (span - window) / 6) for i in range(1, 6)]
    threshold = .32 if less_certain else .40

    def match(point, speed, radius):
        return best_lag(target, source, point - window // 2, window, speed, 0, radius)

    pal = 25 * 1001 / 24000
    standard = (1., pal, 1 / pal, 1000 / 1001, 1001 / 1000)
    radius = min(90 * rate, max(4 * rate, span // 8))
    def assess(speed):
        matches = [match(point, speed, radius) for point in points]
        return median(score for _, score in matches), speed, matches

    candidates = [assess(speed) for speed in standard]
    score, speed, matches = max(candidates)
    if score < .60:
        score, speed, matches = max([*candidates, *(assess(1 + step / 200) for step in range(-10, 11) if step)])
    good = [(point, lag) for point, (lag, score) in zip(points, matches) if score >= threshold]
    if len(good) >= 3:
        slopes = [(lag_b - lag_a) / (point_b - point_a)
                  for index, (point_a, lag_a) in enumerate(good) for point_b, lag_b in good[index + 1:]]
        inferred = speed + median(slopes)
        if .94 <= inferred <= 1.06:
            refined = next((known for known in standard if abs(inferred - known) < .00025), inferred)
            # A cut can resemble gradual drift. Keep the original candidate unless the fit improves.
            refined_matches = assess(refined) if refined != speed else (score, speed, matches)
            if refined_matches[0] >= score - .03:
                score, speed, matches = refined_matches
    lags = [lag for lag, peak in matches if peak >= threshold]
    confidence = 'low'
    if len(lags) < 3:
        return dict(offset_ms=0, speed_ratio=1., confidence=confidence, less_certain=less_certain,
                    deviation_ms=None, cut_warning=False, matched=False, certain=False)
    intercept = median(lags)
    deviation = max(abs(lag - intercept) for lag in lags)
    certain = confirm(target, source, speed, intercept)
    cut_warning = deviation > rate * .3 and not certain
    if certain or not cut_warning and (not less_certain or score >= .45):
        confidence = 'high' if len(lags) == 5 and score >= .74 and not less_certain else 'medium'
    offset = round(-1000 * intercept / rate / speed)
    return dict(offset_ms=offset if abs(offset) >= 20 else 0, speed_ratio=round(speed, 7),
                confidence=confidence, less_certain=less_certain, deviation_ms=round(deviation * 1000 / rate / speed),
                cut_warning=cut_warning, matched=True, certain=certain)
