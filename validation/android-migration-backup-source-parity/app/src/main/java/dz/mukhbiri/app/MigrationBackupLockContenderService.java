package dz.mukhbiri.app;

import android.app.Service;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Message;
import android.os.Messenger;
import android.os.Process;
import android.os.RemoteException;

import java.io.File;
import java.io.IOException;

/** Test-only IPC endpoint hosted in a distinct Android process. */
public final class MigrationBackupLockContenderService extends Service {
    static final int ACQUIRE = 1;
    static final int RELEASE = 2;
    static final int ACQUIRE_AND_DIE = 3;
    static final int ACQUIRE_AND_WRITE = 4;
    static final int ACQUIRED_BEFORE_PROCESS_DEATH = 103;
    static final int ACQUIRED = 101;
    static final int RELEASED = 102;
    static final int WRITE_COMPLETE = 104;
    static final String PAYLOAD = "payload";
    static final String DIRECTORY = "directory";
    static final String PID = "pid";
    static final String ERROR = "error";

    private HandlerThread thread;
    private Messenger messenger;
    private Handler commandHandler;
    private DirectoryFlockLockCandidate held;

    @Override public void onCreate() {
        super.onCreate();
        thread = new HandlerThread("migration-lock-ipc");
        thread.start();
        commandHandler = new Handler(thread.getLooper(), this::handle);
        messenger = new Messenger(commandHandler);
    }

    private boolean handle(Message message) {
        Messenger reply = message.replyTo;
        try {
            if (message.what == ACQUIRE) {
                if (held != null) throw new IOException("lock already held in contender process");
                String path = message.getData().getString(DIRECTORY);
                if (path == null) throw new IOException("directory path missing");
                held = DirectoryFlockLockCandidate.acquire(new File(path));
                send(reply, ACQUIRED, null);
            } else if (message.what == ACQUIRE_AND_WRITE) {
                if (held != null) throw new IOException("lock already held in contender process");
                String path = message.getData().getString(DIRECTORY);
                byte[] payload = message.getData().getByteArray(PAYLOAD);
                if (path == null || payload == null) throw new IOException("directory or payload missing");
                held = DirectoryFlockLockCandidate.acquire(new File(path));
                try (PinnedOwnerDataDirectoryCandidate pinned =
                             PinnedOwnerDataDirectoryCandidate.acquire(held, true)) {
                    new DescriptorRelativeRenameAtomicFileCandidate(pinned).write("ledger.bin", payload);
                }
                send(reply, WRITE_COMPLETE, null);
            } else if (message.what == ACQUIRE_AND_DIE) {
                if (held != null) throw new IOException("lock already held in contender process");
                String path = message.getData().getString(DIRECTORY);
                if (path == null) throw new IOException("directory path missing");
                held = DirectoryFlockLockCandidate.acquire(new File(path));
                send(reply, ACQUIRED_BEFORE_PROCESS_DEATH, null);
                commandHandler.postDelayed(() -> Process.killProcess(Process.myPid()), 500);
            } else if (message.what == RELEASE) {
                if (held != null) {
                    held.close();
                    held = null;
                }
                send(reply, RELEASED, null);
            } else {
                throw new IOException("unknown lock contender command");
            }
        } catch (Exception error) {
            send(reply, message.what, error.toString());
        }
        return true;
    }

    private void send(Messenger reply, int what, String error) {
        if (reply == null) return;
        Message response = Message.obtain(null, what);
        Bundle data = new Bundle();
        data.putInt(PID, Process.myPid());
        if (error != null) data.putString(ERROR, error);
        response.setData(data);
        try { reply.send(response); } catch (RemoteException ignored) { }
    }

    @Override public IBinder onBind(Intent intent) { return messenger.getBinder(); }

    @Override public void onDestroy() {
        if (held != null) {
            try { held.close(); } catch (IOException ignored) { }
            held = null;
        }
        if (thread != null) thread.quitSafely();
        super.onDestroy();
    }
}
