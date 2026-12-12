cmake_minimum_required(VERSION 3.22.1)
project(migration_noreplace_probe C)

add_library(migration_noreplace_probe SHARED renameat2_probe.c)

target_compile_options(migration_noreplace_probe PRIVATE -Wall -Wextra -Werror)
