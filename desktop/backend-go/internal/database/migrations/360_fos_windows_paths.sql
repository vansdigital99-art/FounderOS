-- FounderOS for Windows: a terminal project, its worktrees and a confirmed
-- agent binary are stored by their absolute path on the machine that holds
-- them. 320, 321 and 351 took only paths from "/"; a Windows path starts at
-- its drive letter. Every stored row still passes, and the server checks the
-- full shape before it writes (security.AbsPath).

ALTER TABLE fos_term_projects DROP CONSTRAINT IF EXISTS fos_term_projects_repo_path_check;
ALTER TABLE fos_term_projects ADD CONSTRAINT fos_term_projects_repo_path_check
    CHECK (char_length(repo_path) BETWEEN 2 AND 1024 AND repo_path ~ '^(/|[A-Za-z]:\\)');

ALTER TABLE fos_term_workspaces DROP CONSTRAINT IF EXISTS fos_term_workspaces_path_check;
ALTER TABLE fos_term_workspaces ADD CONSTRAINT fos_term_workspaces_path_check
    CHECK (char_length(path) BETWEEN 2 AND 1024 AND path ~ '^(/|[A-Za-z]:\\)');

ALTER TABLE fos_harness_pins DROP CONSTRAINT IF EXISTS fos_harness_pins_realpath_check;
ALTER TABLE fos_harness_pins ADD CONSTRAINT fos_harness_pins_realpath_check
    CHECK (char_length(realpath) BETWEEN 2 AND 1024 AND realpath ~ '^(/|[A-Za-z]:\\)'
           AND realpath !~ '[[:cntrl:]]');
