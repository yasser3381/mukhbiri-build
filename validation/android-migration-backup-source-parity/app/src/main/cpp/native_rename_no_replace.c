#define _GNU_SOURCE
#include <errno.h>
#include <dirent.h>
#include <fcntl.h>
#include <jni.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/file.h>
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

/* O_NOFOLLOW protects the final directory component only. Parent path
 * components are trusted by this isolated app-private-directory prototype.
 * Once opened, all artifact enumeration and reads use the pinned descriptor.
 */
static int open_directory_nofollow(const char *path) {
    if (path == NULL || path[0] != '/') { errno = EINVAL; return -1; }
    return open_retry(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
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
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeRenameNoReplaceUnderDirectoryLock(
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
    int error_number = 0;
    if (!valid_component(source) || !valid_component(target)) {
        error_number = EINVAL;
    } else {
        struct stat existing;
        int stat_result;
        do { stat_result = fstatat(dirfd, target, &existing, AT_SYMLINK_NOFOLLOW); }
        while (stat_result < 0 && errno == EINTR);
        if (stat_result == 0) {
            error_number = EEXIST;
        } else if (errno != ENOENT) {
            error_number = errno;
        } else {
            int result;
            do { result = renameat(dirfd, source, dirfd, target); }
            while (result < 0 && errno == EINTR);
            if (result < 0) error_number = errno;
        }
    }
    (*env)->ReleaseStringUTFChars(env, target_value, target);
    (*env)->ReleaseStringUTFChars(env, source_value, source);
    return error_number;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeRenameAtReplace(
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
    int error_number = 0;
    if (!valid_component(source) || !valid_component(target)) {
        error_number = EINVAL;
    } else {
        int result;
        do { result = renameat(dirfd, source, dirfd, target); }
        while (result < 0 && errno == EINTR);
        if (result < 0) error_number = errno;
    }
    (*env)->ReleaseStringUTFChars(env, target_value, target);
    (*env)->ReleaseStringUTFChars(env, source_value, source);
    return error_number;
}


JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeLinkAt(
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
    int error_number = 0;
    struct stat metadata;
    if (!valid_component(source) || !valid_component(target)) {
        error_number = EINVAL;
    } else {
        int stat_result;
        do { stat_result = fstatat(dirfd, source, &metadata, AT_SYMLINK_NOFOLLOW); }
        while (stat_result < 0 && errno == EINTR);
        if (stat_result < 0) error_number = errno;
        else if (!S_ISREG(metadata.st_mode)) error_number = EINVAL;
        else {
            int result;
            do { result = linkat(dirfd, source, dirfd, target, 0); }
            while (result < 0 && errno == EINTR);
            if (result < 0) error_number = errno;
        }
    }
    (*env)->ReleaseStringUTFChars(env, target_value, target);
    (*env)->ReleaseStringUTFChars(env, source_value, source);
    return error_number;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeSyncDirectory(
        JNIEnv *env, jclass clazz, jint dirfd) {
    (void) env; (void) clazz;
    return fsync_retry(dirfd);
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeMkdirAt(
        JNIEnv *env, jclass clazz, jint dirfd, jstring name_value, jint mode) {
    (void) clazz;
    if (name_value == NULL) return EINVAL;
    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return ENOMEM;
    int result;
    if (!valid_component(name)) {
        result = EINVAL;
    } else {
        int call_result;
        do { call_result = mkdirat(dirfd, name, (mode_t) mode); }
        while (call_result < 0 && errno == EINTR);
        result = call_result == 0 ? 0 : errno;
    }
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    return result;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeOpenDirectoryAt(
        JNIEnv *env, jclass clazz, jint dirfd, jstring name_value) {
    (void) clazz;
    if (name_value == NULL) return -EINVAL;
    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return -ENOMEM;
    int fd = valid_component(name)
            ? openat_retry(dirfd, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC, 0)
            : (errno = EINVAL, -1);
    int saved = fd < 0 ? errno : 0;
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    return fd < 0 ? -saved : fd;
}
JNIEXPORT jboolean JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeIsDirectoryPathCurrent(
        JNIEnv *env, jclass clazz, jint directory_fd, jstring path_value) {
    (void) clazz;
    if (path_value == NULL) {
        throw_io(env, "directory identity path is null", EINVAL);
        return JNI_FALSE;
    }
    const char *path = (*env)->GetStringUTFChars(env, path_value, NULL);
    if (path == NULL) return JNI_FALSE;
    if (path[0] != '/') {
        (*env)->ReleaseStringUTFChars(env, path_value, path);
        throw_io(env, "directory identity path must be absolute", EINVAL);
        return JNI_FALSE;
    }
    int current_fd = open_directory_nofollow(path);
    int open_error = current_fd < 0 ? errno : 0;
    (*env)->ReleaseStringUTFChars(env, path_value, path);
    if (open_error == ENOENT || open_error == ENOTDIR || open_error == ELOOP) return JNI_FALSE;
    if (open_error != 0) {
        throw_io(env, "open current trusted parent directory", open_error);
        return JNI_FALSE;
    }
    struct stat pinned;
    struct stat current;
    int error_number = 0;
    if (fstat_retry(directory_fd, &pinned) < 0 || fstat_retry(current_fd, &current) < 0) {
        error_number = errno;
    }
    int close_result = close(current_fd);
    int close_error = close_result < 0 ? errno : 0;
    if (error_number != 0) {
        if (close_error != 0) {
            char message[160];
            (void) snprintf(message, sizeof(message),
                    "verify parent directory identity failed with errno=%d; close failed with errno=%d",
                    error_number, close_error);
            jclass type = (*env)->FindClass(env, "java/io/IOException");
            if (type != NULL) (*env)->ThrowNew(env, type, message);
        } else {
            throw_io(env, "verify parent directory identity", error_number);
        }
        return JNI_FALSE;
    }
    if (close_error != 0) {
        throw_io(env, "close current trusted parent directory", close_error);
        return JNI_FALSE;
    }
    if (!S_ISDIR(pinned.st_mode) || !S_ISDIR(current.st_mode)
            || pinned.st_uid != geteuid() || current.st_uid != geteuid()) return JNI_FALSE;
    return pinned.st_dev == current.st_dev && pinned.st_ino == current.st_ino
            ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jboolean JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeIsDirectoryAtCurrent(
        JNIEnv *env, jclass clazz, jint parent_fd, jint child_fd, jstring name_value) {
    (void) clazz;
    if (name_value == NULL) {
        throw_io(env, "directory identity name is null", EINVAL);
        return JNI_FALSE;
    }
    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return JNI_FALSE;
    if (!valid_component(name)) {
        (*env)->ReleaseStringUTFChars(env, name_value, name);
        throw_io(env, "invalid directory identity name", EINVAL);
        return JNI_FALSE;
    }
    struct stat opened;
    struct stat current;
    int error_number = 0;
    if (fstat_retry(child_fd, &opened) < 0) {
        error_number = errno;
    } else {
        int result;
        do { result = fstatat(parent_fd, name, &current, AT_SYMLINK_NOFOLLOW); }
        while (result < 0 && errno == EINTR);
        if (result < 0) error_number = errno;
    }
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    if (error_number == ENOENT || error_number == ENOTDIR || error_number == ELOOP) return JNI_FALSE;
    if (error_number != 0) {
        throw_io(env, "verify trusted child directory identity", error_number);
        return JNI_FALSE;
    }
    if (!S_ISDIR(opened.st_mode) || !S_ISDIR(current.st_mode)
            || opened.st_uid != geteuid() || current.st_uid != geteuid()) return JNI_FALSE;
    return (opened.st_dev == current.st_dev && opened.st_ino == current.st_ino)
            ? JNI_TRUE : JNI_FALSE;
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

JNIEXPORT jobjectArray JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeListDirectory(
        JNIEnv *env, jclass clazz, jint dirfd) {
    (void) clazz;
    /* openat(".") creates an independent open-file description. dup(dirfd)
     * would share the directory offset and make a second enumeration appear empty. */
    int duplicate = openat_retry(dirfd, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0);
    if (duplicate < 0) {
        throw_io(env, "open pinned directory stream", errno);
        return NULL;
    }
    DIR *stream = fdopendir(duplicate);
    if (stream == NULL) {
        int saved = errno;
        close(duplicate);
        throw_io(env, "open directory stream", saved);
        return NULL;
    }

    char **names = NULL;
    size_t count = 0;
    size_t capacity = 0;
    int error_number = 0;
    errno = 0;
    for (;;) {
        struct dirent *entry = readdir(stream);
        if (entry == NULL) {
            if (errno != 0) error_number = errno;
            break;
        }
        if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
        if (count == capacity) {
            size_t next_capacity = capacity == 0 ? 16 : capacity * 2;
            if (next_capacity > 65536 || next_capacity < capacity) {
                error_number = EOVERFLOW;
                break;
            }
            char **next = (char **) realloc(names, next_capacity * sizeof(char *));
            if (next == NULL) {
                error_number = ENOMEM;
                break;
            }
            names = next;
            capacity = next_capacity;
        }
        names[count] = strdup(entry->d_name);
        if (names[count] == NULL) {
            error_number = ENOMEM;
            break;
        }
        count++;
        errno = 0;
    }
    if (closedir(stream) < 0 && error_number == 0) error_number = errno;

    jclass string_class = NULL;
    jobjectArray result = NULL;
    if (error_number == 0) {
        string_class = (*env)->FindClass(env, "java/lang/String");
        if (string_class != NULL) {
            result = (*env)->NewObjectArray(env, (jsize) count, string_class, NULL);
        }
        if (result != NULL) {
            for (size_t i = 0; i < count; i++) {
                jstring name = (*env)->NewStringUTF(env, names[i]);
                if (name == NULL) {
                    result = NULL;
                    break;
                }
                (*env)->SetObjectArrayElement(env, result, (jsize) i, name);
                (*env)->DeleteLocalRef(env, name);
                if ((*env)->ExceptionCheck(env)) {
                    result = NULL;
                    break;
                }
            }
        }
    } else {
        throw_io(env, "enumerate directory", error_number);
    }

    for (size_t i = 0; i < count; i++) free(names[i]);
    free(names);
    return result;
}


JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeAcquireExclusiveLock(
        JNIEnv *env, jclass clazz, jint dirfd, jstring lock_name) {
    (void) clazz;
    if (lock_name == NULL) {
        throw_io(env, "lock name is null", EINVAL);
        return -1;
    }
    const char *name = (*env)->GetStringUTFChars(env, lock_name, NULL);
    if (name == NULL) return -1;
    if (!valid_component(name)) {
        (*env)->ReleaseStringUTFChars(env, lock_name, name);
        throw_io(env, "invalid lock name", EINVAL);
        return -1;
    }
    int fd = openat_retry(dirfd, name, O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0600);
    int saved = errno;
    (*env)->ReleaseStringUTFChars(env, lock_name, name);
    if (fd < 0) {
        throw_io(env, "open exclusive lock", saved);
        return -1;
    }
    struct stat metadata;
    if (fstat_retry(fd, &metadata) < 0) {
        saved = errno;
        close(fd);
        throw_io(env, "stat exclusive lock", saved);
        return -1;
    }
    if (!S_ISREG(metadata.st_mode) || metadata.st_uid != geteuid()
            || metadata.st_nlink != 1 || (metadata.st_mode & 0077) != 0) {
        close(fd);
        throw_io(env, "unsafe exclusive lock file", EPERM);
        return -1;
    }
    int result;
    do { result = flock(fd, LOCK_EX); } while (result < 0 && errno == EINTR);
    if (result < 0) {
        saved = errno;
        close(fd);
        throw_io(env, "acquire exclusive lock", saved);
        return -1;
    }
    return fd;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeReleaseExclusiveLock(
        JNIEnv *env, jclass clazz, jint lockfd) {
    (void) env;
    (void) clazz;
    int first_error = 0;
    if (flock(lockfd, LOCK_UN) < 0) first_error = errno;
    if (close(lockfd) < 0 && first_error == 0) first_error = errno;
    return first_error;
}

JNIEXPORT jboolean JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeIsExclusiveLockCurrent(
        JNIEnv *env, jclass clazz, jint dirfd, jint lockfd, jstring lock_name) {
    (void) clazz;
    if (lock_name == NULL) {
        throw_io(env, "lock identity name is null", EINVAL);
        return JNI_FALSE;
    }
    const char *name = (*env)->GetStringUTFChars(env, lock_name, NULL);
    if (name == NULL) return JNI_FALSE;
    if (!valid_component(name)) {
        (*env)->ReleaseStringUTFChars(env, lock_name, name);
        throw_io(env, "invalid lock identity name", EINVAL);
        return JNI_FALSE;
    }

    struct stat opened;
    struct stat current;
    int error_number = 0;
    if (fstat_retry(lockfd, &opened) < 0) {
        error_number = errno;
    } else {
        int result;
        do {
            result = fstatat(dirfd, name, &current, AT_SYMLINK_NOFOLLOW);
        } while (result < 0 && errno == EINTR);
        if (result < 0) {
            if (errno == ENOENT) {
                (*env)->ReleaseStringUTFChars(env, lock_name, name);
                return JNI_FALSE;
            }
            error_number = errno;
        }
    }
    (*env)->ReleaseStringUTFChars(env, lock_name, name);
    if (error_number != 0) {
        throw_io(env, "verify exclusive lock identity", error_number);
        return JNI_FALSE;
    }

    if (!S_ISREG(opened.st_mode) || !S_ISREG(current.st_mode)
            || opened.st_uid != geteuid() || current.st_uid != geteuid()
            || opened.st_nlink != 1 || current.st_nlink != 1
            || (opened.st_mode & 0077) != 0 || (current.st_mode & 0077) != 0) {
        return JNI_FALSE;
    }
    return (opened.st_dev == current.st_dev && opened.st_ino == current.st_ino)
            ? JNI_TRUE : JNI_FALSE;
}

/* Advisory locking on the pinned directory inode avoids a replaceable lockfile. */
JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeAcquireDirectoryFlock(
        JNIEnv *env, jclass clazz, jint dirfd) {
    (void) env;
    (void) clazz;
    int result;
    do { result = flock(dirfd, LOCK_EX); } while (result < 0 && errno == EINTR);
    return result == 0 ? 0 : errno;
}

JNIEXPORT jint JNICALL
Java_dz_mukhbiri_app_NativeRenameNoReplace_nativeReleaseDirectoryFlock(
        JNIEnv *env, jclass clazz, jint dirfd) {
    (void) env;
    (void) clazz;
    int result;
    do { result = flock(dirfd, LOCK_UN); } while (result < 0 && errno == EINTR);
    return result == 0 ? 0 : errno;
}
