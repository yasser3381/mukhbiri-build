cmake_minimum_required(VERSION 3.22.1)
project(migration_noreplace_probe C)

if(NOT DEFINED MIGRATION_BACKUP_TEST_HOOKS)
    message(FATAL_ERROR "MIGRATION_BACKUP_TEST_HOOKS must be set explicitly by the Android build variant")
endif()

if(CMAKE_BUILD_TYPE STREQUAL "Debug" AND NOT MIGRATION_BACKUP_TEST_HOOKS)
    message(FATAL_ERROR "Debug must enable migration backup test hooks")
elseif(CMAKE_BUILD_TYPE STREQUAL "Release" AND MIGRATION_BACKUP_TEST_HOOKS)
    message(FATAL_ERROR "Release must disable migration backup test hooks")
elseif(NOT CMAKE_BUILD_TYPE STREQUAL "Debug" AND NOT CMAKE_BUILD_TYPE STREQUAL "Release")
    message(FATAL_ERROR "Unexpected CMake build type: ${CMAKE_BUILD_TYPE}")
endif()

message(STATUS "MIGRATION_BACKUP_VARIANT=${CMAKE_BUILD_TYPE}")
message(STATUS "MIGRATION_BACKUP_TEST_HOOKS=${MIGRATION_BACKUP_TEST_HOOKS}")

add_library(migration_noreplace_probe SHARED renameat2_probe.c)

target_compile_options(migration_noreplace_probe PRIVATE -Wall -Wextra -Werror)
