#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <jni.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#ifndef RENAME_NOREPLACE
#define RENAME_NOREPLACE (1U << 0)
#endif
#ifndef __NR_renameat2
#error "renameat2 syscall number unavailable for this Android ABI"
#endif

static int valid_component(const char *name) {
    return name != NULL && name[0] != '\0' && strcmp(name, ".") != 0
            && strcmp(name, "..") != 0 && strchr(name, '/') == NULL;
}

static int open_retry(const char *path, int flags) {
    int result;
    do { result = open(path, flags); } while (result < 0 && errno == EINTR);
    return result;
}

static int openat_retry(int dirfd, const char *name, int flags, mode_t mode) {
    int result;
    do { result = openat(dirfd, name, flags, mode); } while (result < 0 && errno == EINTR);
    return result;
}

/*
 * Resolve an absolute directory path one component at a time. O_NOFOLLOW on
 * openat protects every component, not merely the final component as it does
 * when passed to open(absolute_path).
 */
static int open_directory_nofollow(const char *path) {
    if (path == NULL || path[0] != '/') { errno = EINVAL; return -1; }
    char *copy = strdup(path);
    if (copy == NULL) { errno = ENOMEM; return -1; }
    int current = open_retry("/", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (current < 0) { free(copy); return -1; }

    char *cursor = copy;
    while (*cursor == '/') cursor++;
    while (*cursor != '\\0') {
        char *component = cursor;
        while (*cursor != '\\0' && *cursor != '/') cursor++;
        if (*cursor == '/') { *cursor = '\\0'; cursor++; }
        while (*cursor == '/') cursor++;
        if (component[0] == '\\0' || strcmp(component, ".") == 0
                || strcmp(component, "..") == 0) {
            close(current); free(copy); errno = EINVAL; return -1;
        }
        int next = openat_retry(current, component,
                O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC, 0);
        if (next < 0) {
            int saved = errno; close(current); free(copy); errno = saved; return -1;
        }
        if (close(current) < 0) {
            int saved = errno; close(next); free(copy); errno = saved; return -1;
        }
        current = next;
    }
    free(copy);
    return current;
}

static int fsync_retry(int fd) {
    int result;
    do { result = fsync(fd); } while (result < 0 && errno == EINTR);
    return result == 0 ? 0 : errno;
}

static int fstat_retry(int fd, struct stat *metadata) {
    int result;
    do { result = fstat(fd, metadata); } while (result < 0 && errno == EINTR);
    return result;
}

static int unlinkat_retry(int dirfd, const char *name) {
    int result;
    do { result = unlinkat(dirfd, name, 0); } while (result < 0 && errno == EINTR);
    return result == 0 ? 0 : errno;
}

static void throw_io(JNIEnv *env, const char *operation, int error_number) {
    char message[160];
    (void) snprintf(message, sizeof(message), "%s failed with errno=%d", operation, error_number);
    jclass type = (*env)->FindClass(env, "java/io/IOException");
    if (type != NULL) (*env)->ThrowNew(env, type, message);
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeOpenDirectory(
        JNIEnv *env, jclass clazz, jstring path_value) {
    (void) clazz;
    if (path_value == NULL) return -EINVAL;
    const char *path = (*env)->GetStringUTFChars(env, path_value, NULL);
    if (path == NULL) return -ENOMEM;
    if (path[0] != '/' || path[1] == '\0') {
        (*env)->ReleaseStringUTFChars(env, path_value, path);
        return -EINVAL;
    }
    int fd = open_directory_nofollow(path);
    int saved = fd < 0 ? errno : 0;
    (*env)->ReleaseStringUTFChars(env, path_value, path);
    return fd < 0 ? -saved : fd;
}

static jintArray set_create_status(JNIEnv *env, jintArray result,
        jint primary_error, jint close_error, jint created) {
    jint values[3] = { primary_error, close_error, created };
    (*env)->SetIntArrayRegion(env, result, 0, 3, values);
    return result;
}

JNIEXPORT jintArray JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeCreateAndSyncTracked(
        JNIEnv *env, jclass clazz, jint dirfd, jstring name_value, jbyteArray bytes_value) {
    (void) clazz;

    /*
     * Allocate the result tuple and acquire the Java byte-array view before
     * creating any filesystem object. An allocation failure must never leave
     * a temporary file whose existence Java cannot learn about.
     */
    jintArray status = (*env)->NewIntArray(env, 3);
    if (status == NULL) return NULL;
    if (name_value == NULL || bytes_value == NULL) {
        return set_create_status(env, status, EINVAL, 0, 0);
    }

    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return NULL;
    if (!valid_component(name)) {
        (*env)->ReleaseStringUTFChars(env, name_value, name);
        return set_create_status(env, status, EINVAL, 0, 0);
    }

    jsize length = (*env)->GetArrayLength(env, bytes_value);
    jbyte *bytes = (*env)->GetByteArrayElements(env, bytes_value, NULL);
    if (bytes == NULL) {
        (*env)->ReleaseStringUTFChars(env, name_value, name);
        return NULL; /* Pending JNI allocation exception; no file has been created. */
    }

    int fd = openat_retry(dirfd, name,
            O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) {
        int saved = errno;
        (*env)->ReleaseByteArrayElements(env, bytes_value, bytes, JNI_ABORT);
        (*env)->ReleaseStringUTFChars(env, name_value, name);
        return set_create_status(env, status, saved, 0, 0);
    }

    int primary_error = 0;
    int close_error = 0;
    jsize offset = 0;
    while (primary_error == 0 && offset < length) {
        ssize_t count = write(fd, bytes + offset, (size_t)(length - offset));
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) { primary_error = errno; break; }
        if (count == 0) { primary_error = EIO; break; }
        offset += (jsize) count;
    }
    (*env)->ReleaseByteArrayElements(env, bytes_value, bytes, JNI_ABORT);
    if (primary_error == 0) primary_error = fsync_retry(fd);
    if (close(fd) < 0) close_error = errno;
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    return set_create_status(env, status, primary_error, close_error, 1);
}
JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeRenameNoReplace(
        JNIEnv *env, jclass clazz, jint dirfd, jstring source_value, jstring target_value) {
    (void) clazz;
    if (source_value == NULL || target_value == NULL) return EINVAL;
    const char *source = (*env)->GetStringUTFChars(env, source_value, NULL);
    if (source == NULL) return ENOMEM;
    const char *target = (*env)->GetStringUTFChars(env, target_value, NULL);
    if (target == NULL) {
        (*env)->ReleaseStringUTFChars(env, source_value, source);
        return ENOMEM;
    }
    int saved = 0;
    if (!valid_component(source) || !valid_component(target)) {
        saved = EINVAL;
    } else {
        long result;
        do {
            result = syscall(__NR_renameat2, dirfd, source, dirfd, target, RENAME_NOREPLACE);
        } while (result < 0 && errno == EINTR);
        if (result < 0) saved = errno;
    }
    (*env)->ReleaseStringUTFChars(env, target_value, target);
    (*env)->ReleaseStringUTFChars(env, source_value, source);
    return saved;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeSyncDirectory(
        JNIEnv *env, jclass clazz, jint dirfd) {
    (void) env; (void) clazz;
    return fsync_retry(dirfd);
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeUnlinkAt(
        JNIEnv *env, jclass clazz, jint dirfd, jstring name_value) {
    (void) clazz;
    if (name_value == NULL) return EINVAL;
    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return ENOMEM;
    int result = valid_component(name) ? unlinkat_retry(dirfd, name) : EINVAL;
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    return result;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeCloseDirectory(
        JNIEnv *env, jclass clazz, jint dirfd) {
    (void) env; (void) clazz;
    int result = close(dirfd);
    return result == 0 ? 0 : errno;
}

JNIEXPORT jbyteArray JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeReadFileAt(
        JNIEnv *env, jclass clazz, jint dirfd, jstring name_value, jint max_bytes) {
    (void) clazz;
    if (name_value == NULL || max_bytes < 1) {
        throw_io(env, "invalid descriptor-relative read arguments", EINVAL);
        return NULL;
    }
    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return NULL;
    int error_number = valid_component(name) ? 0 : EINVAL;
    int fd = -1;
    struct stat before;
    struct stat after;
    unsigned char *buffer = NULL;
    size_t expected = 0;
    size_t offset = 0;

    if (error_number == 0) {
        fd = openat_retry(dirfd, name, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK, 0);
        if (fd < 0) error_number = errno;
    }
    if (error_number == 0 && fstat_retry(fd, &before) < 0) error_number = errno;
    if (error_number == 0 && !S_ISREG(before.st_mode)) error_number = EINVAL;
    if (error_number == 0 && (before.st_size < 1 || before.st_size > max_bytes)) error_number = EFBIG;
    if (error_number == 0) {
        expected = (size_t) before.st_size;
        buffer = (unsigned char *) malloc(expected);
        if (buffer == NULL) error_number = ENOMEM;
    }
    while (error_number == 0 && offset < expected) {
        ssize_t count = read(fd, buffer + offset, expected - offset);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) { error_number = errno; break; }
        if (count == 0) { error_number = EIO; break; }
        offset += (size_t) count;
    }
    if (error_number == 0) {
        unsigned char extra;
        ssize_t count;
        do { count = read(fd, &extra, 1); } while (count < 0 && errno == EINTR);
        if (count < 0) error_number = errno;
        else if (count != 0) error_number = EFBIG;
    }
    if (error_number == 0 && fstat_retry(fd, &after) < 0) error_number = errno;
    if (error_number == 0 && (!S_ISREG(after.st_mode) || before.st_dev != after.st_dev
            || before.st_ino != after.st_ino || before.st_size != after.st_size
            || before.st_mtim.tv_sec != after.st_mtim.tv_sec
            || before.st_mtim.tv_nsec != after.st_mtim.tv_nsec
            || before.st_ctim.tv_sec != after.st_ctim.tv_sec
            || before.st_ctim.tv_nsec != after.st_ctim.tv_nsec
            || offset != expected)) error_number = EAGAIN;

    int close_error = 0;
    if (fd >= 0 && close(fd) < 0) close_error = errno;
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    if (error_number != 0 || close_error != 0) {
        if (buffer != NULL) { memset(buffer, 0, expected); free(buffer); }
        jclass publisher = (*env)->FindClass(env, "dz/mukhbiri/app/NativeRenameNoReplacePublisher");
        if (publisher == NULL) return NULL;
        jmethodID make_failure = (*env)->GetStaticMethodID(env, publisher,
                "readFailureFromErrors", "(II)Ljava/io/IOException;");
        if (make_failure == NULL) return NULL;
        jobject failure = (*env)->CallStaticObjectMethod(env, publisher, make_failure,
                (jint) error_number, (jint) close_error);
        if (failure != NULL) (*env)->Throw(env, (jthrowable) failure);
        return NULL;
    }

    jbyteArray result = (*env)->NewByteArray(env, (jsize) expected);
    if (result != NULL) (*env)->SetByteArrayRegion(env, result, 0, (jsize) expected, (const jbyte *) buffer);
    memset(buffer, 0, expected);
    free(buffer);
    return result;
}
