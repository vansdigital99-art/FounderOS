defmodule Canopy.Host do
  @moduledoc """
  What differs between the systems Canopy runs on: its shell, and how a
  command-line tool is started. On macOS and Linux every function here does
  what the callers did before it existed.

  npm, pnpm and yarn install a tool on Windows as `<name>.cmd`, a batch file
  that runs a script with Node. cmd.exe would read the tool's arguments (a
  prompt) a second time, and Elixir refuses to start one, so `resolve/2`
  starts the program the batch file names.
  """

  @shim ~S/"(?:%~dp0|%dp0%)\\?([^"%]+\.(?:js|cjs|mjs|exe))"\s+%\*/

  @spec windows?() :: boolean()
  def windows?, do: match?({:win32, _}, :os.type())

  @doc "The shell that runs a command line with `-c`, and that flag."
  @spec shell(String.t()) :: {String.t(), [String.t()]}
  def shell(name) do
    cond do
      not windows?() -> {name, ["-c"]}
      bash = git_bash() -> {bash, ["-c"]}
      true -> {powershell(), ["-NoProfile", "-Command"]}
    end
  end

  @doc "The interactive shell for a session with nothing else to run."
  @spec login_shell() :: String.t()
  def login_shell, do: if(windows?(), do: git_bash() || powershell(), else: "/bin/bash")

  @doc "A folder that always exists."
  @spec tmp_dir() :: String.t()
  def tmp_dir, do: if(windows?(), do: System.tmp_dir!(), else: "/tmp")

  @doc "The program and arguments that start `binary` with `args`."
  @spec resolve(String.t(), [String.t()]) :: {String.t(), [String.t()]}
  def resolve(binary, args) do
    if windows?() do
      path = System.find_executable(binary) || binary

      if String.downcase(Path.extname(path)) in [".cmd", ".bat"],
        do: shim(path, args),
        else: {path, args}
    else
      {binary, args}
    end
  end

  @doc "`System.cmd/3`, after `resolve/2`."
  @spec cmd(String.t(), [String.t()], keyword()) :: {Collectable.t(), non_neg_integer()}
  def cmd(binary, args, opts \\ []) do
    {file, args} = resolve(binary, args)
    System.cmd(file, args, opts)
  end

  @doc "The script or program a batch file runs, or nil."
  @spec parse_shim(String.t()) :: String.t() | nil
  def parse_shim(text) do
    case Regex.run(Regex.compile!(@shim, "i"), text) do
      [_, target] -> String.replace(target, "\\", "/")
      _ -> nil
    end
  end

  defp shim(path, args) do
    dir = Path.dirname(path)

    with {:ok, text} <- File.read(path),
         rel when is_binary(rel) <- parse_shim(text),
         target = Path.expand(rel, dir),
         true <- File.regular?(target) do
      if String.downcase(Path.extname(target)) == ".exe" do
        {target, args}
      else
        beside = Path.join(dir, "node.exe")
        node = if File.regular?(beside), do: beside, else: System.find_executable("node")
        if node, do: {node, [target | args]}, else: {path, args}
      end
    else
      _ -> {path, args}
    end
  end

  # Git for Windows' own bash, never System32's (that one is WSL).
  defp git_bash do
    from_git =
      case System.find_executable("git") do
        nil -> []
        git -> [Path.expand("../../bin/bash.exe", git)]
      end

    programs =
      for v <- ["ProgramFiles", "LOCALAPPDATA"], d = System.get_env(v) do
        sub = if v == "LOCALAPPDATA", do: "Programs/Git/bin/bash.exe", else: "Git/bin/bash.exe"
        Path.join(d, sub)
      end

    Enum.find(from_git ++ programs, &File.regular?/1)
  end

  defp powershell do
    System.find_executable("pwsh") ||
      Path.join(
        System.get_env("SystemRoot", "C:\\Windows"),
        "System32/WindowsPowerShell/v1.0/powershell.exe"
      )
  end
end
