defmodule Canopy.Sessions.WindowsPty do
  @moduledoc """
  erlexec for Windows, which erlexec doesn't support: the calls and messages
  `Canopy.Sessions.PtyBridge` uses, over a pseudoconsole.

  `fos-pty.exe` (desktop/backend-go/cmd/fos-pty, named by CANOPY_PTY_HELPER)
  holds the pseudoconsole; this process owns the port to it. The owner gets
  `{:stdout, os_pid, data}`, then `{:DOWN, os_pid, :process, pid, reason}`
  with `:normal` or `{:exit_status, code}`.
  """

  use GenServer

  @start_timeout 15_000
  @registry Canopy.Sessions.PtyRegistry

  @spec run([charlist()], list()) :: {:ok, pid(), pos_integer()} | {:error, term()}
  def run(argv, opts) do
    case helper() do
      nil ->
        {:error, "the Windows terminal helper isn't in this build (CANOPY_PTY_HELPER)"}

      helper ->
        with {:ok, pid} <- GenServer.start(__MODULE__, {self(), helper, argv, opts}) do
          {:ok, pid, GenServer.call(pid, :os_pid)}
        end
    end
  end

  @spec send(pos_integer(), iodata()) :: :ok | {:error, :no_process}
  def send(os_pid, data), do: tell(os_pid, {:input, data})

  @spec winsz(pos_integer(), pos_integer(), pos_integer()) :: :ok | {:error, :no_process}
  def winsz(os_pid, rows, cols), do: tell(os_pid, {:resize, rows, cols})

  @spec stop(pos_integer()) :: :ok | {:error, :no_process}
  def stop(os_pid), do: tell(os_pid, :stop)

  defp tell(os_pid, msg) do
    case Registry.lookup(@registry, {:os_pid, os_pid}) do
      [{pid, _}] -> GenServer.cast(pid, msg)
      [] -> {:error, :no_process}
    end
  end

  defp helper do
    path = System.get_env("CANOPY_PTY_HELPER", "")
    if path != "" and File.regular?(path), do: path
  end

  @impl true
  def init({owner, helper, argv, opts}) do
    port = Port.open({:spawn_executable, helper}, [:binary, :exit_status, :hide, packet: 4])
    [bin | args] = Enum.map(argv, &to_string/1)
    {file, args} = Canopy.Host.resolve(bin, args)

    start = %{
      argv: [native(file) | args],
      env: Map.new(Keyword.get(opts, :env, []), fn {k, v} -> {to_string(k), to_string(v)} end),
      cwd: opts |> Keyword.get(:cd, ~c"") |> to_string() |> native(),
      cols: 80,
      rows: 24
    }

    Port.command(port, [?s, Jason.encode!(start)])

    receive do
      {^port, {:data, <<?s, os_pid::32>>}} ->
        {:ok, _} = Registry.register(@registry, {:os_pid, os_pid}, nil)
        Process.monitor(owner)
        {:ok, %{port: port, owner: owner, os_pid: os_pid}}

      {^port, {:data, <<?e, why::binary>>}} ->
        {:stop, why}

      {^port, {:exit_status, code}} ->
        {:stop, "the Windows terminal helper ended (#{code})"}
    after
      @start_timeout -> {:stop, "the Windows terminal helper didn't answer"}
    end
  end

  # CreateProcess and a program's own cwd want backslashes.
  defp native(path), do: String.replace(path, "/", "\\")

  @impl true
  def handle_call(:os_pid, _from, state), do: {:reply, state.os_pid, state}

  @impl true
  def handle_cast({:input, data}, state), do: command(state, [?i, data])

  def handle_cast({:resize, rows, cols}, state),
    do: command(state, <<?r, cols::16, rows::16>>)

  # Closing the port closes the helper's input, which ends the program and
  # everything it started.
  def handle_cast(:stop, state), do: {:stop, :normal, state}

  defp command(state, frame) do
    Port.command(state.port, frame)
    {:noreply, state}
  end

  @impl true
  def handle_info({port, {:data, <<?o, data::binary>>}}, %{port: port} = state) do
    Kernel.send(state.owner, {:stdout, state.os_pid, data})
    {:noreply, state}
  end

  def handle_info({port, {:data, <<?x, code::signed-32>>}}, %{port: port} = state),
    do: ended(code, state)

  def handle_info({port, {:exit_status, _}}, %{port: port} = state), do: ended(1, state)

  def handle_info({:DOWN, _ref, :process, owner, _}, %{owner: owner} = state),
    do: {:stop, :normal, state}

  def handle_info(_other, state), do: {:noreply, state}

  defp ended(code, state) do
    reason = if code == 0, do: :normal, else: {:exit_status, code}
    Kernel.send(state.owner, {:DOWN, state.os_pid, :process, self(), reason})
    {:stop, :normal, state}
  end
end
