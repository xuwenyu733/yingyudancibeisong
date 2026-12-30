package cn.wordquest.transfer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.*;

/** Read back only the document just chosen by its owner. No path, content,
 * URI grant or child identifier is persisted by this helper. */
public final class ExportCopy {
  private ExportCopy() {}
  public static String imageType(String value) {
    if (value == null) return "";
    String mime=value.split(";",2)[0].trim().toLowerCase(java.util.Locale.ROOT);
    return mime.equals("image/jpg") ? "image/jpeg" : mime;
  }
  public enum Status { VERIFIED, MISMATCH, UNCERTAIN, FAILED }
  public interface Destination { OutputStream open() throws IOException; }
  public interface Source { InputStream open() throws IOException; }

  // A cloud document provider can block on open or read even after it has
  // accepted the write. Never grow a queue of private images or block the UI.
  private static final ThreadPoolExecutor checks = new ThreadPoolExecutor(
      0, 1, 10L, TimeUnit.SECONDS, new ArrayBlockingQueue<Runnable>(1),
      task -> { Thread worker = new Thread(task, "WordQuest-readback"); worker.setDaemon(true); return worker; });

  public static Status save(byte[] data, Destination destination, Source source) {
    return save(data, destination, source, 4000);
  }

  static Status save(byte[] data, Destination destination, Source source, long timeoutMs) {
    if (data == null || data.length == 0) return Status.FAILED;
    try (OutputStream output = destination.open()) {
      if (output == null) return Status.FAILED;
      output.write(data);
      output.flush();
    } catch (IOException | RuntimeException error) {
      return Status.FAILED;
    }
    Future<Status> task = null;
    try {
      task = checks.submit(() -> match(data, source));
      return task.get(timeoutMs, TimeUnit.MILLISECONDS);
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
    } catch (ExecutionException | TimeoutException | RuntimeException unavailable) {
      // Write-only and delayed providers cannot confirm a completed copy.
    } finally {
      if (task != null && !task.isDone()) task.cancel(true);
    }
    return Status.UNCERTAIN;
  }

  private static Status match(byte[] data, Source source) throws IOException {
    try (InputStream input = source.open()) {
      if (input == null) return Status.UNCERTAIN;
      byte[] block = new byte[Math.min(16384, data.length)];
      int offset = 0;
      while (offset < data.length) {
        if (Thread.currentThread().isInterrupted()) return Status.UNCERTAIN;
        int count = input.read(block, 0, Math.min(block.length, data.length-offset));
        if (count < 0) return Status.MISMATCH;
        if (count == 0) return Status.UNCERTAIN;
        for (int i = 0; i < count; i++) if (data[offset+i] != block[i]) return Status.MISMATCH;
        offset += count;
      }
      return input.read() == -1 ? Status.VERIFIED : Status.MISMATCH;
    }
  }

  public static String message(Status status, String title) {
    switch (status) {
      case VERIFIED: return title + "已保存并核对完整。";
      case MISMATCH: return "文件与原件不一致，请保留原件，换到下载文件夹重新保存。";
      case UNCERTAIN: return "已写入，暂时无法核对。请先打开文件确认，保留原件。";
      default: return "导出未完成，请检查保存位置和剩余空间。原内容未删除。";
    }
  }
}
