#define _GNU_SOURCE

#include <errno.h>
#include <fcntl.h>
#include <jni.h>
#include <stdint.h>
#include <stdatomic.h>
#include <sys/syscall.h>
#include <unistd.h>

#ifndef RENAME_NOREPLACE
#define RENAME_NOREPLACE (1U << 0)
#endif

#ifndef __NR_renameat2
#error "The Android NDK headers do not expose __NR_renameat2 for this ABI"
#endif

static atomic_int next_rename_errno = ATOMIC_VAR_INIT(0);
static atomic_int open_directory_handles = ATOMIC_VAR_INIT(0);

JNIEXPORT void JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_failNextRenameWithErrno(
        JNIEnv *env, jclass clazz, jint error_number) {
    (void) env;
    (void) clazz;
    atomic_store_explicit(&next_rename_errno, error_number > 0 ? error_number : 0,
                          memory_order_release);
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_renameNoReplace(
        JNIEnv *env, jclass clazz, jstring source_path, jstring target_path) {
    (void) clazz;

    if (source_path == NULL || target_path == NULL) {
        return EINVAL;
    }

    const char *source = (*env)->GetStringUTFChars(env, source_path, NULL);
    if (source == NULL) {
        return ENOMEM;
    }

    const char *target = (*env)->GetStringUTFChars(env, target_path, NULL);
    if (target == NULL) {
        (*env)->ReleaseStringUTFChars(env, source_path, source);
        return ENOMEM;
    }

    int injected_error = atomic_exchange_explicit(&next_rename_errno, 0,
                                                   memory_order_acq_rel);
    if (injected_error != 0) {
        (*env)->ReleaseStringUTFChars(env, target_path, target);
        (*env)->ReleaseStringUTFChars(env, source_path, source);
        return (jint) injected_error;
    }

    long result = syscall(__NR_renameat2, AT_FDCWD, source,
                          AT_FDCWD, target, RENAME_NOREPLACE);
    int error_number = (result == 0) ? 0 : errno;

    (*env)->ReleaseStringUTFChars(env, target_path, target);
    (*env)->ReleaseStringUTFChars(env, source_path, source);
    return (jint) error_number;
}


#include <stdlib.h>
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
    if (fd >= 0) atomic_fetch_add_explicit(&open_directory_handles, 1, memory_order_relaxed);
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
    if (child >= 0) atomic_fetch_add_explicit(&open_directory_handles, 1, memory_order_relaxed);
    return child < 0 ? -saved : child;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeMkdirAt(
        JNIEnv *env, jclass clazz, jint parent_fd, jstring java_name, jint mode) {
    (void) clazz;
    const char *name = NULL;
    int conversion_error = java_string_to_utf(env, java_name, &name);
    if (conversion_error != 0) return conversion_error;
    if (!valid_single_component(name) || mode < 0 || (mode & ~0777) != 0) {
        (*env)->ReleaseStringUTFChars(env, java_name, name);
        return EINVAL;
    }
    int result = mkdirat(parent_fd, name, (mode_t) mode);
    int saved = result == 0 ? 0 : errno;
    (*env)->ReleaseStringUTFChars(env, java_name, name);
    return saved;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeRenameNoReplaceAt(
        JNIEnv *env, jclass clazz, jint dir_fd, jstring java_source, jstring java_target) {
    (void) clazz;
    const char *source = NULL;
    const char *target = NULL;
    int conversion_error = java_string_to_utf(env, java_source, &source);
    if (conversion_error != 0) return conversion_error;
    conversion_error = java_string_to_utf(env, java_target, &target);
    if (conversion_error != 0) {
        (*env)->ReleaseStringUTFChars(env, java_source, source);
        return conversion_error;
    }
    if (!valid_single_component(source) || !valid_single_component(target)) {
        (*env)->ReleaseStringUTFChars(env, java_target, target);
        (*env)->ReleaseStringUTFChars(env, java_source, source);
        return EINVAL;
    }
    long result = syscall(__NR_renameat2, dir_fd, source, dir_fd, target, RENAME_NOREPLACE);
    int saved = result == 0 ? 0 : errno;
    (*env)->ReleaseStringUTFChars(env, java_target, target);
    (*env)->ReleaseStringUTFChars(env, java_source, source);
    return saved;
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

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeFsyncDirectory(
        JNIEnv *env, jclass clazz, jint dir_fd) {
    (void) env;
    (void) clazz;
    int result;
    do {
        result = fsync(dir_fd);
    } while (result < 0 && errno == EINTR);
    return result == 0 ? 0 : errno;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeCloseDirectory(
        JNIEnv *env, jclass clazz, jint dir_fd) {
    (void) env;
    (void) clazz;
    int result = close(dir_fd);
    int saved = result == 0 ? 0 : errno;
    atomic_fetch_sub_explicit(&open_directory_handles, 1, memory_order_relaxed);
    return saved;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeDirectoryOps_nativeOpenDirectoryHandleCount(
        JNIEnv *env, jclass clazz) {
    (void) env;
    (void) clazz;
    return atomic_load_explicit(&open_directory_handles, memory_order_relaxed);
}
