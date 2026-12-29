package cn.wordquest.trial.offline;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Single inclusive byte range for the bundled offline recordings. */
final class MediaRange {
  private static final Pattern BYTES = Pattern.compile("bytes=([0-9]*)-([0-9]*)", Pattern.CASE_INSENSITIVE);
  final long start;
  final long end;
  private MediaRange(long start, long end) {
    this.start = start;
    this.end = end;
  }
  static MediaRange parse(String header, long size) {
    if (size <= 0) return null;
    if (header == null) return new MediaRange(0, size - 1);
    Matcher parts = BYTES.matcher(header.trim());
    if (!parts.matches()) return null;
    try {
      String first = parts.group(1), last = parts.group(2);
      if (first.isEmpty()) {
        if (last.isEmpty()) return null;
        long suffix = Long.parseLong(last);
        return suffix > 0 ? new MediaRange(Math.max(0, size - suffix), size - 1) : null;
      }
      long from = Long.parseLong(first);
      long to = last.isEmpty() ? size - 1 : Math.min(size - 1, Long.parseLong(last));
      return from <= to ? new MediaRange(from, to) : null;
    } catch (NumberFormatException overflow) {
      return null;
    }
  }
}
