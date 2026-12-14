cmake_minimum_required(VERSION 3.22.1)
project(migration_noreplace_probe C)

if(NOT DEFINED MIGRATION_BACKUP_VARIANT)
    message(FATAL_ERROR "MIGRATION_BACKUP_VARIANT must be set explicitly by the Android build variant")
endif()

if(NOT DEFINED MIGRATION_BACKUP_TEST_HOOKS)
    message(FATAL_ERROR "MIGRATION_BACKUP_TEST_HOOKS must be set explicitly by the Android build variant")
endif()

if(MIGRATION_BACKUP_VARIANT STREQUAL "DEBUG")
    if(NOT MIGRATION_BACKUP_TEST_HOOKS)
        message(FATAL_ERROR "Debug variant must enable migration backup test hooks")
    endif()
elseif(MIGRATION_BACKUP_VARIANT STREQUAL "RELEASE")
    if(MIGRATION_BACKUP_TEST_HOOKS)
        message(FATAL_ERROR "Release variant must disable migration backup test hooks")
    endif()
else()
    message(FATAL_ERROR "Unexpected Android build variant: ${MIGRATION_BACKUP_VARIANT}")
endif()

message(STATUS "MIGRATION_BACKUP_VARIANT=${MIGRATION_BACKUP_VARIANT}")
message(STATUS "MIGRATION_BACKUP_TEST_HOOKS=${MIGRATION_BACKUP_TEST_HOOKS}")
message(STATUS "MIGRATION_BACKUP_CMAKE_BUILD_TYPE=${CMAKE_BUILD_TYPE}")

add_library(migration_noreplace_probe SHARED renameat2_probe.c)

if(MIGRATION_BACKUP_TEST_HOOKS)
    target_compile_definitions(migration_noreplace_probe PRIVATE MIGRATION_BACKUP_TEST_HOOKS=1)
endif()

target_compile_options(migration_noreplace_probe PRIVATE -Wall -Wextra -Werror)
