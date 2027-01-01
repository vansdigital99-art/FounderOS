# A real shell on a real pseudoconsole through Canopy.Sessions.WindowsPty.
# Run with Canopy's compiled code on the path and CANOPY_PTY_HELPER set.
{:ok, _} = Application.ensure_all_started(:jason)
{:ok, _} = Registry.start_link(keys: :unique, name: Canopy.Sessions.PtyRegistry)
alias Canopy.Sessions.WindowsPty

defmodule Check do
  def read(os_pid, want, seen \\ "") do
    if String.contains?(seen, want) do
      seen
    else
      receive do
        {:stdout, ^os_pid, data} -> read(os_pid, want, seen <> data)
      after
        20_000 -> raise "no #{want} in #{inspect(seen)}"
      end
    end
  end
end

cmd = Path.join(System.fetch_env!("SystemRoot"), "System32/cmd.exe")
argv = [String.to_charlist(cmd), ~c"/d"]
opts = [:stdin, :stdout, {:env, [{~c"FOS_X", ~c"from-env"}]}, :monitor, {:cd, String.to_charlist(System.tmp_dir!())}]

{:ok, _, os_pid} = WindowsPty.run(argv, opts)
Check.read(os_pid, ">")
:ok = WindowsPty.winsz(os_pid, 40, 120)
:ok = WindowsPty.send(os_pid, "echo [%FOS_X%]\r")
Check.read(os_pid, "[from-env]")
:ok = WindowsPty.send(os_pid, "exit 7\r")

receive do
  {:DOWN, ^os_pid, :process, _, {:exit_status, 7}} -> :ok
after
  20_000 -> raise "no exit code"
end

{:ok, _, os_pid} = WindowsPty.run(argv, opts)
Check.read(os_pid, ">")
:ok = WindowsPty.stop(os_pid)
Process.sleep(3_000)
{list, 0} = System.cmd("tasklist", ["/FI", "PID eq #{os_pid}", "/NH", "/FO", "CSV"])
if String.contains?(list, "\"#{os_pid}\""), do: raise("the shell outlived its session")

{:error, why} = WindowsPty.run([~c"C:/no/such.exe"], opts)
# The agents' own programs, as npm installs them.
versions =
  for cli <- ["claude", "codex"] do
    {file, _} = Canopy.Host.resolve(cli, [])
    if String.ends_with?(String.downcase(file), ".cmd"), do: raise("#{file} wasn't resolved")
    {out, 0} = Canopy.Host.cmd(cli, ["--version"], stderr_to_stdout: true)
    String.trim(out)
  end
{shell, flags} = Canopy.Host.shell("sh")
{"hi\n", 0} = System.cmd(shell, flags ++ ["echo hi"])
IO.puts("pseudoconsole sessions work; missing program: #{why}; agents #{Enum.join(versions, ", ")}; shell #{shell}")
