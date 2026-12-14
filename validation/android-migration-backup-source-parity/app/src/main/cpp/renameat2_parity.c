#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <jni.h>
#include <sys/syscall.h>
#include <sys/stat.h>
#include <unistd.h>
#include <string.h>
#include <stdio.h>
#include <stdlib.h>

#ifndef RENAME_NOREPLACE
#define RENAME_NOREPLACE (1U << 0)
#endif
#ifndef __NR_renameat2
#error "renameat2 syscall number unavailable for this Android ABI"
#endif

#ifdef MIGRATION_BACKUP_TEST_HOOKS
static int migration_backup_fault_mask;
static int migration_backup_rename_errno;

static int consume_fault(int bit) {
    int previous = __atomic_fetch_and(&migration_backup_fault_mask, ~bit, __ATOMIC_SEQ_CST);
    return (previous & bit) != 0;
}

JNIEXPORT void JNICALL Java_dz_mukhbiri_app_MigrationBackupSourceParityTest_setNativeFaults(
        JNIEnv *env, jclass clazz, jint mask) {
    (void) env; (void) clazz;
    __atomic_store_n(&migration_backup_fault_mask, mask, __ATOMIC_SEQ_CST);
}

JNIEXPORT void JNICALL Java_dz_mukhbiri_app_MigrationBackupSourceParityTest_setNativeRenameErrno(
        JNIEnv *env, jclass clazz, jint error_number) {
    (void) env; (void) clazz;
    __atomic_store_n(&migration_backup_rename_errno, error_number, __ATOMIC_SEQ_CST);
}
#endif

static int sync_retry(int fd) {
    int result;
    do { result = fsync(fd); } while (result < 0 && errno == EINTR);
    return result == 0 ? 0 : errno;
}

JNIEXPORT jint JNICALL Java_dz_mukhbiri_app_NoReplacePublicationProbe_openDirectory(
        JNIEnv *env, jclass clazz, jstring path_value) {
    (void) clazz;
    if (path_value == NULL) return -EINVAL;
    const char *path = (*env)->GetStringUTFChars(env, path_value, NULL);
    if (path == NULL) return -ENOMEM;
    int fd = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    int saved = fd < 0 ? errno : 0;
    (*env)->ReleaseStringUTFChars(env, path_value, path);
    return fd < 0 ? -saved : fd;
}

JNIEXPORT jint JNICALL Java_dz_mukhbiri_app_NoReplacePublicationProbe_createAndSync(
        JNIEnv *env, jclass clazz, jint dirfd, jstring name_value, jbyteArray bytes_value) {
    (void) clazz;
    if (name_value == NULL || bytes_value == NULL) return EINVAL;
    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return ENOMEM;
    if (name[0] == '\0' || strchr(name, '/') != NULL || strcmp(name, ".") == 0 || strcmp(name, "..") == 0) {
        (*env)->ReleaseStringUTFChars(env, name_value, name);
        return EINVAL;
    }
    int fd = openat(dirfd, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    int saved = fd < 0 ? errno : 0;
    jsize length = (*env)->GetArrayLength(env, bytes_value);
    jbyte *bytes = saved == 0 ? (*env)->GetByteArrayElements(env, bytes_value, NULL) : NULL;
    if (saved == 0 && bytes == NULL) saved = ENOMEM;
    jsize offset = 0;
    while (saved == 0 && offset < length) {
        ssize_t count = write(fd, bytes + offset, (size_t)(length - offset));
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) { saved = errno; break; }
        if (count == 0) { saved = EIO; break; }
        offset += (jsize)count;
    }
    if (bytes != NULL) (*env)->ReleaseByteArrayElements(env, bytes_value, bytes, JNI_ABORT);
    if (saved == 0) saved = sync_retry(fd);
    if (fd >= 0) {
        int close_result = close(fd);
        if (saved == 0 && close_result < 0) saved = errno;
    }
    if (saved != 0) (void)unlinkat(dirfd, name, 0);
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    return saved;
}

JNIEXPORT jint JNICALL Java_dz_mukhbiri_app_NoReplacePublicationProbe_renameNoReplace(
        JNIEnv *env, jclass clazz, jint dirfd, jstring source_value, jstring target_value) {
    (void) clazz;
    if (source_value == NULL || target_value == NULL) return EINVAL;
    const char *source = (*env)->GetStringUTFChars(env, source_value, NULL);
    if (source == NULL) return ENOMEM;
    const char *target = (*env)->GetStringUTFChars(env, target_value, NULL);
    if (target == NULL) { (*env)->ReleaseStringUTFChars(env, source_value, source); return ENOMEM; }
    int saved;
    if (source[0] == '\0' || target[0] == '\0' || strchr(source, '/') != NULL || strchr(target, '/') != NULL
            || strcmp(source, ".") == 0 || strcmp(source, "..") == 0
            || strcmp(target, ".") == 0 || strcmp(target, "..") == 0) {
        saved = EINVAL;
    } else {
#ifdef MIGRATION_BACKUP_TEST_HOOKS
        int injected_errno = __atomic_exchange_n(&migration_backup_rename_errno, 0, __ATOMIC_SEQ_CST);
        if (injected_errno != 0) {
            saved = injected_errno;
        } else
#endif
        {
            long result = syscall(__NR_renameat2, dirfd, source, dirfd, target, RENAME_NOREPLACE);
            saved = result == 0 ? 0 : errno;
        }
    }
    (*env)->ReleaseStringUTFChars(env, target_value, target);
    (*env)->ReleaseStringUTFChars(env, source_value, source);
    return saved;
}

JNIEXPORT jint JNICALL Java_dz_mukhbiri_app_NoReplacePublicationProbe_syncDirectory(
        JNIEnv *env, jclass clazz, jint dirfd) {
    (void) env; (void) clazz;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    if (consume_fault(16)) return EIO;
#endif
    return sync_retry(dirfd);
}

JNIEXPORT jint JNICALL Java_dz_mukhbiri_app_NoReplacePublicationProbe_unlinkAt(
        JNIEnv *env, jclass clazz, jint dirfd, jstring name_value) {
    (void) clazz;
    if (name_value == NULL) return EINVAL;
    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return ENOMEM;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    if (consume_fault(8)) {
        (*env)->ReleaseStringUTFChars(env, name_value, name);
        return EACCES;
    }
#endif
    int result = unlinkat(dirfd, name, 0);
    int saved = result == 0 ? 0 : errno;
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    return saved;
}

JNIEXPORT jint JNICALL Java_dz_mukhbiri_app_NoReplacePublicationProbe_closeDirectory(
        JNIEnv *env, jclass clazz, jint dirfd) {
    (void) env; (void) clazz;
    int result = close(dirfd);
    return result == 0 ? 0 : errno;
}

/* Tracked create: negative errno means openat failed before the name existed;
 * positive errno means the name was created and a later operation failed. */
JNIEXPORT jint JNICALL Java_dz_mukhbiri_app_NoReplacePublicationProbe_createAndSyncTracked(
        JNIEnv *env, jclass clazz, jint dirfd, jstring name_value, jbyteArray bytes_value) {
    (void) clazz;
    if (name_value == NULL || bytes_value == NULL) return -EINVAL;
    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return -ENOMEM;
    if (name[0] == '\0' || strchr(name, '/') != NULL || strcmp(name, ".") == 0 || strcmp(name, "..") == 0) {
        (*env)->ReleaseStringUTFChars(env, name_value, name);
        return -EINVAL;
    }
    int fd = openat(dirfd, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) {
        int saved = errno;
        (*env)->ReleaseStringUTFChars(env, name_value, name);
        return -saved;
    }
    int saved = 0;
    jsize length = (*env)->GetArrayLength(env, bytes_value);
    jbyte *bytes = (*env)->GetByteArrayElements(env, bytes_value, NULL);
    if (bytes == NULL) saved = ENOMEM;
    jsize offset = 0;
    while (saved == 0 && offset < length) {
#ifdef MIGRATION_BACKUP_TEST_HOOKS
        if (consume_fault(1)) { saved = EIO; break; }
#endif
        ssize_t count = write(fd, bytes + offset, (size_t)(length - offset));
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) { saved = errno; break; }
        if (count == 0) { saved = EIO; break; }
        offset += (jsize) count;
    }
    if (bytes != NULL) (*env)->ReleaseByteArrayElements(env, bytes_value, bytes, JNI_ABORT);
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    if (saved == 0) saved = consume_fault(2) ? EIO : sync_retry(fd);
#else
    if (saved == 0) saved = sync_retry(fd);
#endif
    int close_result = close(fd);
    if (close_result < 0 && saved == 0) saved = errno;
#ifdef MIGRATION_BACKUP_TEST_HOOKS
    else if (saved == 0 && consume_fault(4)) saved = EIO;
#endif
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    return saved;
}


static int openat_retry(int dirfd, const char *name, int flags) {
    int result;
    do { result = openat(dirfd, name, flags); } while (result < 0 && errno == EINTR);
    return result;
}

static int fstat_retry(int fd, struct stat *metadata) {
    int result;
    do { result = fstat(fd, metadata); } while (result < 0 && errno == EINTR);
    return result;
}

/* Descriptor-relative, no-follow, bounded read-back for the candidate publisher. */
JNIEXPORT jbyteArray JNICALL Java_dz_mukhbiri_app_NoReplacePublicationProbe_readFileAt(
        JNIEnv *env, jclass clazz, jint dirfd, jstring name_value, jint max_bytes) {
    (void) clazz;
    if (name_value == NULL || max_bytes < 1) {
        jclass error_class = (*env)->FindClass(env, "java/io/IOException");
        if (error_class != NULL) (*env)->ThrowNew(env, error_class, "invalid descriptor-relative read arguments");
        return NULL;
    }
    const char *name = (*env)->GetStringUTFChars(env, name_value, NULL);
    if (name == NULL) return NULL;
    int error_number = 0;
    if (name[0] == '\0' || strchr(name, '/') != NULL || strcmp(name, ".") == 0 || strcmp(name, "..") == 0) {
        error_number = EINVAL;
    }
    int fd = -1;
    struct stat before;
    struct stat after;
    unsigned char *buffer = NULL;
    size_t expected = 0;
    size_t offset = 0;
    if (error_number == 0) {
        fd = openat_retry(dirfd, name, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK);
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
    if (fd >= 0) {
        if (close(fd) < 0 && error_number == 0) error_number = errno;
    }
    (*env)->ReleaseStringUTFChars(env, name_value, name);
    if (error_number != 0) {
        if (buffer != NULL) { memset(buffer, 0, expected); free(buffer); }
        char message[128];
        (void) snprintf(message, sizeof(message), "openat read-back failed errno=%d", error_number);
        jclass error_class = (*env)->FindClass(env, "java/io/IOException");
        if (error_class != NULL) (*env)->ThrowNew(env, error_class, message);
        return NULL;
    }
    jbyteArray result = (*env)->NewByteArray(env, (jsize) expected);
    if (result != NULL) (*env)->SetByteArrayRegion(env, result, 0, (jsize) expected, (const jbyte *) buffer);
    memset(buffer, 0, expected);
    free(buffer);
    return result;
}
