#define _GNU_SOURCE

#include <errno.h>
#include <fcntl.h>
#include <jni.h>
#include <stdint.h>
#ifdef MIGRATION_BACKUP_TEST_HOOKS
#include <stdatomic.h>
#endif
#include <sys/syscall.h>
#include <unistd.h>

#ifndef RENAME_NOREPLACE
#define RENAME_NOREPLACE (1U << 0)
#endif

#ifndef __NR_renameat2
#error "The Android NDK headers do not expose __NR_renameat2 for this ABI"
#endif

#ifdef MIGRATION_BACKUP_TEST_HOOKS
static atomic_int open_directory_handles = ATOMIC_VAR_INIT(0);
static atomic_int next_directory_sync_eintr_count = ATOMIC_VAR_INIT(0);
static atomic_int next_directory_sync_errno = ATOMIC_VAR_INIT(0);
static atomic_int next_directory_close_errno = ATOMIC_VAR_INIT(0);
static atomic_int next_file_close_errno = ATOMIC_VAR_INIT(0);
static atomic_int next_create_fstat_errno = ATOMIC_VAR_INIT(0);
static atomic_int next_create_close_errno = ATOMIC_VAR_INIT(0);
static atomic_int next_create_non_regular = ATOMIC_VAR_INIT(0);
static atomic_int next_renameat_errno = ATOMIC_VAR_INIT(0);
#endif

#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>

static int valid_single_component(const char *name) {
    return name != NULL && name[0] != '\0'
            && strcmp(name, ".") != 0
            && strcmp(name, "..") != 0
            && strchr(name, '/') == NULL;
}

static int java_string_to_utf(JNIEnv *env, jstring value, const char **out) {
    if (value == NULL) return EINVAL;
    *out = (*env)->GetStringUTFChars(env, value, NULL);
    return *out == NULL ? ENOMEM : 0;
}

static void throw_native_errno(JNIEnv *env, const char *operation, int error_number) {
    jclass exception_class = (*env)->FindClass(
            env, "dz/mukhbiri/app/NativeErrnoException");
    if (exception_class == NULL) return;
    jmethodID constructor = (*env)->GetMethodID(
            env, exception_class, "<init>", "(Ljava/lang/String;I)V");
    if (constructor == NULL) {
        (*env)->DeleteLocalRef(env, exception_class);
        return;
    }
    jstring operation_string = (*env)->NewStringUTF(env, operation);
    if (operation_string != NULL) {
        jobject exception = (*env)->NewObject(
                env, exception_class, constructor, operation_string, (jint) error_number);
        if (exception != NULL) {
            (*env)->Throw(env, (jthrowable) exception);
            (*env)->DeleteLocalRef(env, exception);
        }
        (*env)->DeleteLocalRef(env, operation_string);
    }
    (*env)->DeleteLocalRef(env, exception_class);
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeOpenTrustedDirectory(
        JNIEnv *env, jclass clazz, jstring java_path) {
    (void) clazz;
    const char *path = NULL;
    int conversion_error = java_string_to_utf(env, java_path, &path);
    if (conversion_error != 0) return -conversion_error;
    if (path[0] != '/' || path[1] == '\0') {
        (*env)->ReleaseStringUTFChars(env, java_path, path);
        return -EINVAL;
    }

    /*
     * Android apps cannot open/list the filesystem root under SELinux.
     * The caller must supply an OS-provided, app-private trusted anchor
     * (for this harness: Context.getCacheDir() plus a test-created child).
     * O_NOFOLLOW rejects a symlink at the final component. All subsequent
     * traversal is descriptor-relative and each child uses O_NOFOLLOW.
     * This intentionally does not claim to validate ancestors of the anchor.
     */
    int fd = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    int saved = fd < 0 ? errno : 0;
    (*env)->ReleaseStringUTFChars(env, java_path, path);
    if (fd >= 0) {
#ifdef MIGRATION_BACKUP_TEST_HOOKS
        atomic_fetch_add_explicit(&open_directory_handles, 1, memory_order_relaxed);
#endif
    }
    return fd < 0 ? -saved : fd;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeOpenChild(
        JNIEnv *env, jclass clazz, jint parent_fd, jstring java_name) {
    (void) clazz;
    const char *name = NULL;
    int conversion_error = java_string_to_utf(env, java_name, &name);
    if (conversion_error != 0) return -conversion_error;
    if (!valid_single_component(name)) {
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        return -EINVAL;
    }
    int child = openat(parent_fd, name,
                       O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    int saved = child < 0 ? errno : 0;
    (*env)->ReleaseStringUTFChars(env, java_name, name);
    if (child >= 0) {
#ifdef MIGRATION_BACKUP_TEST_HOOKS
        atomic_fetch_add_explicit(&open_directory_handles, 1, memory_order_relaxed);
#endif
    }
    return child < 0 ? -saved : child;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeMkdirAt(
        JNIEnv *env, jclass clazz, jint parent_fd, jstring java_name, jint mode) {
    (void) clazz;
    const char *name = NULL;
    int conversion_error = java_string_to_utf(env, java_name, &name);
    if (conversion_error != 0) return -conversion_error;
    if (!valid_single_component(name) || mode < 0 || (mode & ~0777) != 0) {
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        return -EINVAL;
    }
    int result = mkdirat(parent_fd, name, (mode_t) mode);
    int saved = result == 0 ? 0 : errno;
    (*env)->ReleaseStringUTFChars(env, java_name, name);
    return saved == 0 ? 0 : -saved;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeRenameNoReplaceAt(
        JNIEnv *env, jclass clazz, jint dir_fd, jstring java_source, jstring java_target) {
    (void) clazz;
    const char *source = NULL;
    const char *target = NULL;
    int conversion_error = java_string_to_utf(env, java_source, &source);
    if (conversion_error != 0) return -conversion_error;
    conversion_error = java_string_to_utf(env, java_target, &target);
    if (conversion_error != 0) {
        (*env)->ReleaseStringUTFChars(env, java_source, source);
        return -conversion_error;
    }
    if (!valid_single_component(source) || !valid_single_component(target)) {
        (*env)->ReleaseStringUTFChars(env, java_target, target);
        (*env)->ReleaseStringUTFChars(env, java_source, source);
        return -EINVAL;
    }
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int injected_error = atomic_exchange_explicit(&next_renameat_errno, 0, memory_order_acq_rel);
    long result = injected_error != 0 ? -1 : syscall(__NR_renameat2, dir_fd, source, dir_fd, target, RENAME_NOREPLACE);
    int saved = injected_error != 0 ? injected_error : (result == 0 ? 0 : errno);
#else
    long result = syscall(__NR_renameat2, dir_fd, source, dir_fd, target, RENAME_NOREPLACE);
    int saved = result == 0 ? 0 : errno;
#endif
    (*env)->ReleaseStringUTFChars(env, java_target, target);
    (*env)->ReleaseStringUTFChars(env, java_source, source);
    return saved == 0 ? 0 : -saved;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeEntryExistsAt(
        JNIEnv *env, jclass clazz, jint dir_fd, jstring java_name) {
    (void) clazz;
    const char *name = NULL;
    int conversion_error = java_string_to_utf(env, java_name, &name);
    if (conversion_error != 0) return -conversion_error;
    if (!valid_single_component(name)) {
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        return -EINVAL;
    }
    struct stat st;
    int result = fstatat(dir_fd, name, &st, AT_SYMLINK_NOFOLLOW);
    int saved = result == 0 ? 0 : errno;
    (*env)->ReleaseStringUTFChars(env, java_name, name);
    if (result == 0) return 1;
    return saved == ENOENT ? 0 : -saved;
}

#ifdef MIGRATION_BACKUP_TEST_HOOKS
JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeSetDirectorySyncEintrCountForTest(
        JNIEnv *env, jclass clazz, jint count) {
    (void) env;
    (void) clazz;
    atomic_store_explicit(&next_directory_sync_eintr_count,
                          count > 0 ? count : 0, memory_order_release);
}

JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeSetDirectoryFaultsForTest(
        JNIEnv *env, jclass clazz, jint sync_error, jint close_error, jint rename_error) {
    (void) env; (void) clazz;
    atomic_store_explicit(&next_directory_sync_errno, sync_error > 0 ? sync_error : 0, memory_order_release);
    atomic_store_explicit(&next_directory_close_errno, close_error > 0 ? close_error : 0, memory_order_release);
    atomic_store_explicit(&next_renameat_errno, rename_error > 0 ? rename_error : 0, memory_order_release);
}
#endif

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeFsyncDirectory(
        JNIEnv *env, jclass clazz, jint dir_fd) {
    (void) env;
    (void) clazz;
    int result;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int injected_error = atomic_exchange_explicit(&next_directory_sync_errno, 0, memory_order_acq_rel);
    if (injected_error != 0) return -injected_error;
    int simulated_eintr = atomic_exchange_explicit(
            &next_directory_sync_eintr_count, 0, memory_order_acq_rel);
    do {
        if (simulated_eintr > 0) {
            simulated_eintr--;
            errno = EINTR;
            result = -1;
        } else {
            result = fsync(dir_fd);
        }
    } while (result < 0 && errno == EINTR);
#else
    do {
        result = fsync(dir_fd);
    } while (result < 0 && errno == EINTR);
#endif
    return result == 0 ? 0 : -errno;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeCloseDirectory(
        JNIEnv *env, jclass clazz, jint dir_fd) {
    (void) env;
    (void) clazz;
    int result = close(dir_fd);
    int saved = result == 0 ? 0 : errno;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int injected_error = atomic_exchange_explicit(&next_directory_close_errno, 0, memory_order_acq_rel);
    if (injected_error != 0) saved = injected_error;
    atomic_fetch_sub_explicit(&open_directory_handles, 1, memory_order_relaxed);
#endif
    return saved == 0 ? 0 : -saved;
}

#ifdef MIGRATION_BACKUP_TEST_HOOKS
JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeOpenDirectoryHandleCount(
        JNIEnv *env, jclass clazz) {
    (void) env;
    (void) clazz;
    return atomic_load_explicit(&open_directory_handles, memory_order_relaxed);
}
#endif


/* Descriptor-relative regular-file operations for the isolated migration harness. */
#ifdef MIGRATION_BACKUP_TEST_HOOKS
static atomic_int open_file_handles = ATOMIC_VAR_INIT(0);
static atomic_int write_chunk_limit = ATOMIC_VAR_INIT(0);
static atomic_int next_write_errno = ATOMIC_VAR_INIT(0);
static atomic_int next_write_error_after_bytes = ATOMIC_VAR_INIT(0);
static atomic_int next_write_eintr_count = ATOMIC_VAR_INIT(0);
static atomic_int next_file_sync_errno = ATOMIC_VAR_INIT(0);
static atomic_int next_file_sync_eintr_count = ATOMIC_VAR_INIT(0);
static atomic_int next_unlink_errno = ATOMIC_VAR_INIT(0);
static atomic_int next_read_close_errno = ATOMIC_VAR_INIT(0);
static atomic_int next_read_newbytearray_oom = ATOMIC_VAR_INIT(0);
static atomic_int next_read_malloc_oom = ATOMIC_VAR_INIT(0);
#endif

static int close_read_fd(int fd) {
    int result = close(fd);
    int saved = result == 0 ? 0 : errno;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int injected = atomic_exchange_explicit(&next_read_close_errno, 0, memory_order_acq_rel);
    if (saved == 0 && injected != 0) saved = injected;
#endif
    return saved;
}


/* Preserve the VM's original OOM throwable; attach close diagnostics only as suppressed. */
static void close_read_fd_preserving_exception(JNIEnv *env, int fd) {
    jthrowable primary = (*env)->ExceptionOccurred(env);
    if (primary != NULL) (*env)->ExceptionClear(env);
    int close_error = close_read_fd(fd);
    if (primary != NULL && close_error != 0) {
        jclass throwable_class = (*env)->FindClass(env, "java/lang/Throwable");
        jmethodID add_suppressed = throwable_class == NULL ? NULL
                : (*env)->GetMethodID(env, throwable_class, "addSuppressed",
                                      "(Ljava/lang/Throwable;)V");
        jclass io_class = (*env)->FindClass(env, "java/io/IOException");
        jmethodID io_ctor = io_class == NULL ? NULL
                : (*env)->GetMethodID(env, io_class, "<init>", "(Ljava/lang/String;)V");
        jstring detail = (*env)->NewStringUTF(env, "close read fd failed during OOM cleanup");
        jobject secondary = (io_ctor == NULL || detail == NULL) ? NULL
                : (*env)->NewObject(env, io_class, io_ctor, detail);
        if (secondary != NULL && add_suppressed != NULL) {
            (*env)->CallVoidMethod(env, primary, add_suppressed, secondary);
        }
        if ((*env)->ExceptionCheck(env)) (*env)->ExceptionClear(env);
        if (secondary != NULL) (*env)->DeleteLocalRef(env, secondary);
        if (detail != NULL) (*env)->DeleteLocalRef(env, detail);
        if (io_class != NULL) (*env)->DeleteLocalRef(env, io_class);
        if (throwable_class != NULL) (*env)->DeleteLocalRef(env, throwable_class);
    }
    if (primary != NULL) {
        (*env)->Throw(env, primary);
        (*env)->DeleteLocalRef(env, primary);
    } else if (close_error != 0) {
        jclass oom_class = (*env)->FindClass(env, "java/lang/OutOfMemoryError");
        if (oom_class != NULL) {
            char message[96];
            snprintf(message, sizeof(message),
                    "file read allocation failed; close_errno=%d", close_error);
            (*env)->ThrowNew(env, oom_class, message);
            (*env)->DeleteLocalRef(env, oom_class);
        }
    }
}

#ifdef MIGRATION_BACKUP_TEST_HOOKS
JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeSetFileFaultsForTest(
        JNIEnv *env, jclass clazz, jint write_error, jint write_error_after_bytes,
        jint write_eintr_count, jint sync_error, jint unlink_error) {
    (void) env; (void) clazz;
    atomic_store_explicit(&next_write_errno, write_error > 0 ? write_error : 0, memory_order_release);
    atomic_store_explicit(&next_write_error_after_bytes,
                          write_error_after_bytes > 0 ? write_error_after_bytes : 0,
                          memory_order_release);
    atomic_store_explicit(&next_write_eintr_count,
                          write_eintr_count > 0 ? write_eintr_count : 0,
                          memory_order_release);
    atomic_store_explicit(&next_file_sync_errno, sync_error > 0 ? sync_error : 0, memory_order_release);
    atomic_store_explicit(&next_unlink_errno, unlink_error > 0 ? unlink_error : 0, memory_order_release);
    atomic_store_explicit(&next_file_close_errno, 0, memory_order_release);
}
#endif

static void throw_create_file_error(JNIEnv *env, const char *message) {
    jclass exception_class = (*env)->FindClass(env, "java/io/IOException");
    if (exception_class != NULL) (*env)->ThrowNew(env, exception_class, message);
}

#ifdef MIGRATION_BACKUP_TEST_HOOKS
JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeSetCreateFileFaultsForTest(
        JNIEnv *env, jclass clazz, jint fstat_error, jint close_error,
        jboolean force_non_regular) {
    (void) env; (void) clazz;
    atomic_store_explicit(&next_create_fstat_errno,
            fstat_error > 0 ? fstat_error : 0, memory_order_release);
    atomic_store_explicit(&next_create_close_errno,
            close_error > 0 ? close_error : 0, memory_order_release);
    atomic_store_explicit(&next_create_non_regular,
            force_non_regular ? 1 : 0, memory_order_release);
}
#endif

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeCreateFileAt(
        JNIEnv *env, jclass clazz, jint parent_fd, jstring java_name, jint mode) {
    (void) clazz;
    const char *name = NULL;
    int conversion_error = java_string_to_utf(env, java_name, &name);
    if (conversion_error != 0) return -conversion_error;
    if (!valid_single_component(name) || mode < 0 || (mode & ~0777) != 0) {
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        return -EINVAL;
    }
    int fd = openat(parent_fd, name,
                    O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC,
                    (mode_t) mode);
    if (fd < 0) {
        int open_error = errno;
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        return -open_error;
    }

    struct stat st;
    int saved = 0;
    int non_regular = 0;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int injected_fstat_error = atomic_exchange_explicit(
            &next_create_fstat_errno, 0, memory_order_acq_rel);
    int force_non_regular = atomic_exchange_explicit(
            &next_create_non_regular, 0, memory_order_acq_rel);
    saved = injected_fstat_error;
#else
    int force_non_regular = 0;
#endif
    if (saved == 0 && fstat(fd, &st) != 0) {
        saved = errno;
    } else if (saved == 0 && (force_non_regular || !S_ISREG(st.st_mode))) {
        saved = EINVAL;
        non_regular = 1;
    }

    if (saved != 0) {
        /* close(2) is attempted exactly once; never retry a failed close. */
        int close_result = close(fd);
        int close_error = close_result == 0 ? 0 : errno;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
        int injected_close_error = atomic_exchange_explicit(
                &next_create_close_errno, 0, memory_order_acq_rel);
        if (close_error == 0 && injected_close_error != 0) {
            close_error = injected_close_error;
        }
#endif
        char message[160];
        const char *operation = non_regular
                ? "created entry is not a regular file"
                : "fstat created file failed";
        int cleanup_result = unlinkat(parent_fd, name, 0);
        int cleanup_error = cleanup_result == 0 ? 0 : errno;
        if (close_error != 0 && cleanup_error != 0) {
            snprintf(message, sizeof(message),
                    "%s; errno=%d; close_errno=%d; cleanup_errno=%d",
                    operation, saved, close_error, cleanup_error);
        } else if (close_error != 0) {
            snprintf(message, sizeof(message),
                    "%s; errno=%d; close_errno=%d", operation, saved, close_error);
        } else if (cleanup_error != 0) {
            snprintf(message, sizeof(message),
                    "%s; errno=%d; cleanup_errno=%d", operation, saved, cleanup_error);
        } else {
            snprintf(message, sizeof(message), "%s; errno=%d", operation, saved);
        }
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        throw_create_file_error(env, message);
        return -1;
    }

    (*env)->ReleaseStringUTFChars(env, java_name, name);
    #ifdef MIGRATION_BACKUP_TEST_HOOKS
    atomic_fetch_add_explicit(&open_file_handles, 1, memory_order_relaxed);
    #endif
    return fd;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeWriteFully(
        JNIEnv *env, jclass clazz, jint file_fd, jbyteArray data) {
    (void) clazz;
    if (data == NULL) return -EINVAL;
    jsize length = (*env)->GetArrayLength(env, data);
    jbyte *bytes = (*env)->GetByteArrayElements(env, data, NULL);
    if (bytes == NULL) return -ENOMEM;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int simulated_eintr = atomic_exchange_explicit(
            &next_write_eintr_count, 0, memory_order_acq_rel);
#endif
    jsize offset = 0;
    int saved = 0;
    while (offset < length) {
        /* Inject EINTR as a failed write syscall so the production retry branch is exercised. */
        ssize_t written;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
        if (simulated_eintr > 0) {
            simulated_eintr--;
            errno = EINTR;
            written = -1;
        } else {
            int pending_error = atomic_load_explicit(&next_write_errno, memory_order_acquire);
            int fail_after = atomic_load_explicit(
                    &next_write_error_after_bytes, memory_order_relaxed);
            if (pending_error != 0 && offset >= fail_after) {
                int injected_error = atomic_exchange_explicit(
                        &next_write_errno, 0, memory_order_acq_rel);
                if (injected_error != 0) { saved = injected_error; break; }
            }
            size_t amount = (size_t) (length - offset);
            int limit = atomic_load_explicit(&write_chunk_limit, memory_order_relaxed);
            if (limit > 0 && amount > (size_t) limit) amount = (size_t) limit;
            written = write(file_fd, bytes + offset, amount);
        }
#else
        written = write(file_fd, bytes + offset, (size_t) (length - offset));
#endif
        if (written < 0 && errno == EINTR) continue;
        if (written < 0) { saved = errno; break; }
        if (written == 0) { saved = EIO; break; }
        offset += (jsize) written;
    }
    (*env)->ReleaseByteArrayElements(env, data, bytes, JNI_ABORT);
    return saved == 0 ? 0 : -saved;
}


#ifdef MIGRATION_BACKUP_TEST_HOOKS
JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeSetFileCloseErrnoForTest(
        JNIEnv *env, jclass clazz, jint error_number) {
    (void) env; (void) clazz;
    atomic_store_explicit(&next_file_close_errno, error_number > 0 ? error_number : 0, memory_order_release);
}


JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeSetReadAllocationFaultsForTest(
        JNIEnv *env, jclass clazz, jboolean fail_byte_array, jboolean fail_malloc) {
    (void) env; (void) clazz;
    atomic_store_explicit(&next_read_newbytearray_oom, fail_byte_array ? 1 : 0,
                          memory_order_release);
    atomic_store_explicit(&next_read_malloc_oom, fail_malloc ? 1 : 0,
                          memory_order_release);
}

JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeSetReadCloseErrnoForTest(
        JNIEnv *env, jclass clazz, jint error_number) {
    (void) env; (void) clazz;
    atomic_store_explicit(&next_read_close_errno, error_number > 0 ? error_number : 0,
                          memory_order_release);
}

JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeSetFileSyncEintrCountForTest(
        JNIEnv *env, jclass clazz, jint count) {
    (void) env; (void) clazz;
    atomic_store_explicit(&next_file_sync_eintr_count,
                          count > 0 ? count : 0, memory_order_release);
}
#endif

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeSyncFile(
        JNIEnv *env, jclass clazz, jint file_fd) {
    (void) env; (void) clazz;
    int result;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int injected_error = atomic_exchange_explicit(&next_file_sync_errno, 0, memory_order_acq_rel);
    if (injected_error != 0) return -injected_error;
    int simulated_eintr = atomic_exchange_explicit(
            &next_file_sync_eintr_count, 0, memory_order_acq_rel);
    do {
        if (simulated_eintr > 0) {
            simulated_eintr--;
            errno = EINTR;
            result = -1;
        } else {
            result = fsync(file_fd);
        }
    } while (result < 0 && errno == EINTR);
#else
    do {
        result = fsync(file_fd);
    } while (result < 0 && errno == EINTR);
#endif
    return result == 0 ? 0 : -errno;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeCloseFile(
        JNIEnv *env, jclass clazz, jint file_fd) {
    (void) env; (void) clazz;
    int result = close(file_fd);
    int saved = result == 0 ? 0 : errno;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int injected_error = atomic_exchange_explicit(&next_file_close_errno, 0, memory_order_acq_rel);
    if (injected_error != 0) saved = injected_error;
    atomic_fetch_sub_explicit(&open_file_handles, 1, memory_order_relaxed);
#endif
    return saved == 0 ? 0 : -saved;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeUnlinkAt(
        JNIEnv *env, jclass clazz, jint dir_fd, jstring java_name) {
    (void) clazz;
    const char *name = NULL;
    int conversion_error = java_string_to_utf(env, java_name, &name);
    if (conversion_error != 0) return -conversion_error;
    if (!valid_single_component(name)) {
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        return -EINVAL;
    }
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int injected_error = atomic_exchange_explicit(&next_unlink_errno, 0, memory_order_acq_rel);
    if (injected_error != 0) {
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        return -injected_error;
    }
#endif
    int result = unlinkat(dir_fd, name, 0);
    int saved = result == 0 ? 0 : errno;
    (*env)->ReleaseStringUTFChars(env, java_name, name);
    return saved == 0 ? 0 : -saved;
}

JNIEXPORT jbyteArray JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeReadFileAt(
        JNIEnv *env, jclass clazz, jint dir_fd, jstring java_name, jint max_bytes) {
    (void) clazz;
    const char *name = NULL;
    int conversion_error = java_string_to_utf(env, java_name, &name);
    if (conversion_error != 0) {
        jclass ex = (*env)->FindClass(env, "java/io/IOException");
        if (ex != NULL) (*env)->ThrowNew(env, ex, "invalid file name");
        return NULL;
    }
    if (!valid_single_component(name)) {
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        jclass ex = (*env)->FindClass(env, "java/io/IOException");
        if (ex != NULL) (*env)->ThrowNew(env, ex, "invalid file name");
        return NULL;
    }
    /* O_NONBLOCK prevents a raced FIFO/device entry from hanging before fstat. */
    int fd = openat(dir_fd, name, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
    int saved = fd < 0 ? errno : 0;
    (*env)->ReleaseStringUTFChars(env, java_name, name);
    if (fd < 0) {
        throw_native_errno(env, "openat read", saved);
        return NULL;
    }
    struct stat st;
    if (fstat(fd, &st) != 0) saved = errno;
    else if (!S_ISREG(st.st_mode)) saved = EINVAL;
    else if (max_bytes < 1 || max_bytes > (27 * 1024 * 1024 + 1024)) saved = EINVAL;
    else if (st.st_size < 0 || st.st_size > max_bytes) saved = EFBIG;
    if (saved != 0) {
        int close_error = close_read_fd(fd);
        char message[128];
        if (close_error != 0) {
            snprintf(message, sizeof(message),
                    "unsafe file rejected; errno=%d; close_errno=%d", saved, close_error);
        } else {
            snprintf(message, sizeof(message), "unsafe file rejected; errno=%d", saved);
        }
        jclass ex = (*env)->FindClass(env, "java/io/IOException");
        if (ex != NULL) (*env)->ThrowNew(env, ex, message);
        return NULL;
    }
    jsize length = (jsize) st.st_size;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int inject_byte_array_oom = atomic_exchange_explicit(
            &next_read_newbytearray_oom, 0, memory_order_acq_rel);
#else
    int inject_byte_array_oom = 0;
#endif
    jbyteArray result = NULL;
    if (inject_byte_array_oom) {
        jclass oom = (*env)->FindClass(env, "java/lang/OutOfMemoryError");
        if (oom != NULL) (*env)->ThrowNew(env, oom, "injected byte array allocation failure");
        if (oom != NULL) (*env)->DeleteLocalRef(env, oom);
    } else {
        result = (*env)->NewByteArray(env, length);
    }
    if (result == NULL) {
        close_read_fd_preserving_exception(env, fd);
        return NULL;
    }
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    int inject_malloc_oom = atomic_exchange_explicit(
            &next_read_malloc_oom, 0, memory_order_acq_rel);
#else
    int inject_malloc_oom = 0;
#endif
    jbyte *buffer = length == 0 ? NULL
            : (inject_malloc_oom ? NULL : (jbyte *) malloc((size_t) length));
    if (length > 0 && buffer == NULL) {
        int close_error = close_read_fd(fd);
        jclass ex = (*env)->FindClass(env, "java/lang/OutOfMemoryError");
        if (ex != NULL) {
            char message[96];
            if (close_error != 0) {
                snprintf(message, sizeof(message),
                        "file read allocation failed; close_errno=%d", close_error);
            } else {
                snprintf(message, sizeof(message), "file read allocation failed");
            }
            (*env)->ThrowNew(env, ex, message);
            (*env)->DeleteLocalRef(env, ex);
        }
        return NULL;
    }
    jsize offset = 0;
    while (offset < length) {
        ssize_t count = read(fd, buffer + offset, (size_t) (length - offset));
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) { saved = errno; break; }
        if (count == 0) { saved = EIO; break; }
        offset += (jsize) count;
    }
    if (saved == 0) {
        unsigned char extra;
        ssize_t count;
        do { count = read(fd, &extra, 1); } while (count < 0 && errno == EINTR);
        if (count < 0) saved = errno;
        else if (count != 0) saved = EFBIG;
    }
    int close_error = close_read_fd(fd);
    if (saved == 0 && length > 0) (*env)->SetByteArrayRegion(env, result, 0, length, buffer);
    free(buffer);
    if (saved != 0 || close_error != 0) {
        char message[160];
        if (saved != 0 && close_error != 0) {
            snprintf(message, sizeof(message),
                    "read file failed; errno=%d; close_errno=%d", saved, close_error);
        } else if (saved != 0) {
            snprintf(message, sizeof(message), "read file failed; errno=%d", saved);
        } else {
            snprintf(message, sizeof(message), "close read fd failed; errno=%d", close_error);
        }
        jclass ex = (*env)->FindClass(env, "java/io/IOException");
        if (ex != NULL) (*env)->ThrowNew(env, ex, message);
        return NULL;
    }
    return result;
}

#ifdef MIGRATION_BACKUP_TEST_HOOKS
JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeSetWriteChunkLimitForTest(
        JNIEnv *env, jclass clazz, jint limit) {
    (void) env; (void) clazz;
    atomic_store_explicit(&write_chunk_limit, limit > 0 ? limit : 0, memory_order_relaxed);
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_nativeOpenFileHandleCount(
        JNIEnv *env, jclass clazz) {
    (void) env; (void) clazz;
    return atomic_load_explicit(&open_file_handles, memory_order_relaxed);
}
#endif
