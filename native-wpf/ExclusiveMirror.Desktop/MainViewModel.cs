using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Runtime.CompilerServices;
using ExclusiveMirror.Core.Models;

namespace ExclusiveMirror.Desktop
{
    /// <summary>
    /// Live MainViewModel — starts strictly with real empty device/metrics state
    /// (zero hardcoded demo devices or simulated 120 FPS figures).
    /// </summary>
    public class MainViewModel : INotifyPropertyChanged
    {
        private NavSection _currentSection = NavSection.Dashboard;
        private DeviceInfo? _selectedDevice;
        private StreamMetrics _metrics = new StreamMetrics
        {
            Active = false,
            CurrentFps = 0,
            AverageFps = 0,
            DroppedFrames = 0,
            EstimatedBitrateMbps = 0,
        };
        private string _statusMessage = "Waiting for Android device connection (USB / Wireless ADB / Wi-Fi).";
        private string _activeProfile = "LowLatency";

        public ObservableCollection<DeviceInfo> Devices { get; } = new ObservableCollection<DeviceInfo>();

        public NavSection CurrentSection
        {
            get => _currentSection;
            set { _currentSection = value; OnPropertyChanged(); }
        }

        public DeviceInfo? SelectedDevice
        {
            get => _selectedDevice;
            set { _selectedDevice = value; OnPropertyChanged(); }
        }

        public StreamMetrics Metrics
        {
            get => _metrics;
            set { _metrics = value; OnPropertyChanged(); }
        }

        public string StatusMessage
        {
            get => _statusMessage;
            set { _statusMessage = value; OnPropertyChanged(); }
        }

        public string ActiveProfile
        {
            get => _activeProfile;
            set { _activeProfile = value; OnPropertyChanged(); }
        }

        public event PropertyChangedEventHandler? PropertyChanged;
        protected void OnPropertyChanged([CallerMemberName] string? name = null) =>
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
    }
}
