#define _GNU_SOURCE

#include <errno.h>
#include <fcntl.h>
#include <jni.h>
#include <stdint.h>
#include <sys/syscall.h>
#include <unistd.h>

#ifndef RENAME_NOREPLACE
#define RENAME_NOREPLACE (1U << 0)
#endif

#ifndef __NR_renameat2
#error "The Android NDK headers do not expose __NR_renameat2 for this ABI"
#endif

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

    long result = syscall(__NR_renameat2, AT_FDCWD, source,
                          AT_FDCWD, target, RENAME_NOREPLACE);
    int error_number = (result == 0) ? 0 : errno;

    (*env)->ReleaseStringUTFChars(env, target_path, target);
    (*env)->ReleaseStringUTFChars(env, source_path, source);
    return (jint) error_number;
}
