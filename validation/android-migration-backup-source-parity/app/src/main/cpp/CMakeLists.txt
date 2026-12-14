cmake_minimum_required(VERSION 3.22.1)
project(migration_noreplace_parity C)
add_library(migration_noreplace_parity SHARED renameat2_parity.c)
target_compile_options(migration_noreplace_parity PRIVATE -Wall -Wextra -Werror)
