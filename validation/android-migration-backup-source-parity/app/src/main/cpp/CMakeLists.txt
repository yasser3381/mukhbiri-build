cmake_minimum_required(VERSION 3.22.1)
project(migration_noreplace_parity C)
option(MIGRATION_BACKUP_TEST_HOOKS "Compile validation-only native fault injection hooks" OFF)
add_library(migration_noreplace_parity SHARED renameat2_parity.c)
target_compile_options(migration_noreplace_parity PRIVATE -Wall -Wextra -Werror)
target_compile_definitions(migration_noreplace_parity PRIVATE
    $<$<BOOL:${MIGRATION_BACKUP_TEST_HOOKS}>:MIGRATION_BACKUP_TEST_HOOKS=1>
)
